#!/usr/bin/env bash
# Update every Finance copy on this machine to the latest `main`.
#
#   sudo /opt/finance/app/deploy/update.sh           # update if main has moved
#   sudo /opt/finance/app/deploy/update.sh --force   # rebuild and restart even if it hasn't,
#                                                    # or retry a commit that failed before
#
# finance-update.timer runs this every 15 minutes. Steps:
#   1. Compare the running commit with main on GitHub; stop if they match.
#   2. Build and test the new commit in a staging folder (the running app is untouched).
#      If install, build or tests fail, stop: every copy keeps running the old version.
#   3. Back up every copy's database.
#   4. Swap the staging folder in, refresh changed systemd units, restart every copy
#      and check its health. If any copy is unhealthy, swap the previous version back
#      and restart again.
set -euo pipefail

ROOT=/opt/finance
APP=$ROOT/app
STAGING=$ROOT/staging
PREVIOUS=$ROOT/app.previous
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

main() {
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
  log "Updating ${current:0:7} -> ${target:0:7}"

  # 2. Build and test in staging.
  rm -rf "$STAGING"
  git clone --quiet "$remote" "$STAGING"
  git -C "$STAGING" checkout --quiet --detach "$target"
  # Chain with && on purpose: `set -e` is ignored inside a command followed by `||`.
  if ! (cd "$STAGING" \
        && npm ci --no-audit --no-fund \
        && npm run build \
        && npm test \
        && npm prune --omit=dev --no-audit --no-fund); then
    log "Install, build or tests failed for ${target:0:7}. Nothing was changed."
    rm -rf "$STAGING"
    mkdir -p "$(dirname "$FAILED")" && echo "$target" > "$FAILED"
    exit 1
  fi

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
