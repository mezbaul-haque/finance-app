#!/usr/bin/env bash
# Update every Finance copy on this machine to the latest `main`.
#
#   sudo /opt/finance/app/deploy/update.sh           # update if main has moved
#   sudo /opt/finance/app/deploy/update.sh --force   # rebuild and restart even if it hasn't,
#                                                    # or retry a commit that failed before
#
# finance-update.timer runs this every 15 minutes. Steps:
#   1. Compare the running commit with main on GitHub; stop if they match.
#   2. Install, build and test the new commit as the unprivileged finance-build user, in its
#      own folder (the running app is untouched). That user can't read any copy's data or
#      settings. If anything fails, stop: every copy keeps running the old version.
#      Root then puts together the release: source from its own clone, plus the built files.
#   3. Back up every copy's database.
#   4. Swap the staging folder in, refresh changed systemd units, restart every copy
#      and check its health. If any copy is unhealthy, swap the previous version back
#      and restart again.
set -euo pipefail

ROOT=/opt/finance
APP=$ROOT/app
STAGING=$ROOT/staging
PREVIOUS=$ROOT/app.previous
# Packages and tests run here, never as root. Create the user once (docs/deployment.md).
BUILD_USER=finance-build
WORK=/var/lib/finance-update/build
# Remembers a commit that failed, so the timer doesn't rebuild it every 15 minutes.
FAILED=/var/lib/finance-update/failed-commit
export PATH=$ROOT/node/bin:/usr/bin:/bin

log() { echo "[finance-update] $*"; }

# The primary copy ("") plus every additional copy with /etc/finance-<name>/finance.env.
copies() {
  echo ""
  local dir
  for dir in /etc/finance-*/; do
    [[ -f "${dir}finance.env" ]] && basename "$dir" | sed 's/^finance-//'
  done
  return 0
}

unit_for() { if [[ -z "$1" ]]; then echo finance.service; else echo "finance@$1.service"; fi; }
env_for() { if [[ -z "$1" ]]; then echo /etc/finance/finance.env; else echo "/etc/finance-$1/finance.env"; fi; }

healthy() {
  local port
  port=$(sed -n 's/^PORT=//p' "$(env_for "$1")")
  local _
  for _ in $(seq 1 15); do
    curl -fsS "http://127.0.0.1:${port:-8787}/api/health" >/dev/null 2>&1 && return 0
    sleep 1
  done
  return 1
}

restart_all() {
  local copy unit failed=0
  while IFS= read -r copy; do
    unit=$(unit_for "$copy")
    systemctl restart "$unit" </dev/null
    if healthy "$copy"; then log "$unit is healthy"; else log "$unit is NOT healthy"; failed=1; fi
  done < <(copies)
  return $failed
}

# Copy changed unit files from the new release, but only units already installed here.
refresh_units() {
  local file name changed=0
  for file in "$APP"/deploy/*.service "$APP"/deploy/*.timer; do
    name=$(basename "$file")
    if [[ -f "/etc/systemd/system/$name" ]] && ! cmp -s "$file" "/etc/systemd/system/$name"; then
      cp "$file" "/etc/systemd/system/$name"
      log "Updated /etc/systemd/system/$name"
      changed=1
    fi
  done
  if [[ $changed -eq 1 ]]; then systemctl daemon-reload; fi
  return 0
}

# Install, build and test $WORK in a sandbox: no root, no home folders, and nothing writable
# except $WORK and its own npm cache. Leftover processes are killed when it ends.
build() {
  systemd-run --quiet --wait --pipe --collect --unit=finance-build \
    -p User="$BUILD_USER" -p Group="$BUILD_USER" -p WorkingDirectory="$WORK" \
    -p CacheDirectory=finance-build -p RuntimeMaxSec=15min \
    -p NoNewPrivileges=yes -p CapabilityBoundingSet= -p ProtectSystem=strict -p ReadWritePaths="$WORK" \
    -p ProtectHome=yes -p PrivateTmp=yes -p PrivateDevices=yes -p ProtectProc=invisible \
    -E PATH="$PATH" -E HOME=/var/cache/finance-build -E npm_config_cache=/var/cache/finance-build/npm \
    bash -c 'npm ci --no-audit --no-fund && npm run build && npm test && npm prune --omit=dev --no-audit --no-fund' </dev/null
}

# Copy the built files into the release as plain root-owned files that only root can change.
collect() {
  local part
  [[ -f "$WORK/dist/index.html" && -d "$WORK/node_modules" ]] || return 1
  for part in dist node_modules; do
    rm -rf "${STAGING:?}/$part"
    cp -R --no-dereference "$WORK/$part" "$STAGING/$part" || return 1
  done
  chmod -R u=rwX,go=rX "$STAGING/dist" "$STAGING/node_modules"
}

main() {
  umask 022
  local force=0
  [[ "${1:-}" == "--force" ]] && force=1

  # One run at a time (the timer and a manual run could overlap).
  exec 9>/run/finance-update.lock
  flock -n 9 || { log "Another update is running."; exit 0; }

  local remote current target
  remote=$(git -C "$APP" remote get-url origin)
  current=$(git -C "$APP" rev-parse HEAD)
  target=$(git ls-remote "$remote" refs/heads/main | cut -f1)
  [[ -n "$target" ]] || { log "Couldn't read main from $remote."; exit 1; }
  if [[ $force -eq 0 ]]; then
    [[ "$target" == "$current" ]] && exit 0   # Nothing to do; stay quiet.
    [[ -f "$FAILED" && "$(cat "$FAILED")" == "$target" ]] && exit 0   # Already failed; wait for a new commit.
  fi
  if ! id -u "$BUILD_USER" >/dev/null 2>&1; then
    log "The $BUILD_USER user is missing, so ${target:0:7} wasn't installed. Nothing was changed. Create it once:"
    log "  sudo useradd --system --user-group --home-dir /nonexistent --shell /usr/sbin/nologin $BUILD_USER"
    exit 1
  fi
  log "Updating ${current:0:7} -> ${target:0:7}"

  # 2. Build and test in staging.
  rm -rf "$STAGING"
  git clone --quiet "$remote" "$STAGING"
  git -C "$STAGING" checkout --quiet --detach "$target"
  # The build gets a copy without .git: root later runs git in the release, so nothing the
  # build could have changed there may be used.
  rm -rf "$WORK"
  mkdir -p "$(dirname "$WORK")"
  cp -R --no-dereference "$STAGING" "$WORK"
  rm -rf "$WORK/.git"
  chown -R --no-dereference "$BUILD_USER:$BUILD_USER" "$WORK"
  if ! { build && collect; }; then
    log "Install, build or tests failed for ${target:0:7}. Nothing was changed."
    rm -rf "$STAGING" "$WORK"
    mkdir -p "$(dirname "$FAILED")" && echo "$target" > "$FAILED"
    exit 1
  fi

  rm -rf "$WORK"

  # 3. Back up every copy with the code that is running now.
  local copy
  while IFS= read -r copy; do
    "$APP/deploy/finance-cli" ${copy:+--copy "$copy"} backup </dev/null >/dev/null
    log "Backed up ${copy:-the primary copy}"
  done < <(copies)

  # 4. Swap in, restart, and roll back if any copy is unhealthy.
  rm -rf "$PREVIOUS"
  mv "$APP" "$PREVIOUS"
  mv "$STAGING" "$APP"
  refresh_units
  if restart_all; then
    rm -f "$FAILED"
    log "Updated to ${target:0:7}. The previous version is kept in $PREVIOUS."
    exit 0
  fi

  log "Rolling back to ${current:0:7}."
  mkdir -p "$(dirname "$FAILED")" && echo "$target" > "$FAILED"
  rm -rf "$STAGING"
  mv "$APP" "$STAGING"
  mv "$PREVIOUS" "$APP"
  refresh_units
  if restart_all; then
    log "Rolled back to ${current:0:7}. The failed version is in $STAGING for inspection."
  else
    log "Rollback also failed. Check: journalctl -u 'finance*'"
  fi
  exit 1
}

# Read the whole script before running it: the update replaces the folder this file lives in.
main "$@"; exit
