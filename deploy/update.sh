#!/usr/bin/env bash
# Update every Finance copy on this machine to the latest main:
# pull, install, build, back up each copy, restart each copy, then check its health.
#   sudo /opt/finance/app/deploy/update.sh
set -euo pipefail

main() {
  local app=/opt/finance/app
  export PATH=/opt/finance/node/bin:/usr/bin:/bin
  cd "$app"

  local before
  before=$(git rev-parse --short HEAD)
  git pull --ff-only
  npm ci --no-audit --no-fund
  npm run build
  npm prune --omit=dev --no-audit --no-fund

  # The primary copy ("") plus every additional copy that has /etc/finance-<name>/finance.env.
  local copies=("") dir
  for dir in /etc/finance-*/; do
    [[ -f "${dir}finance.env" ]] && copies+=("$(basename "$dir" | sed 's/^finance-//')")
  done

  # Back up every copy before restarting: migrations run when a copy starts.
  local copy
  for copy in "${copies[@]}"; do
    "$app/deploy/finance-cli" ${copy:+--copy "$copy"} backup >/dev/null
    echo "Backed up ${copy:-primary copy}"
  done

  local unit env_file port
  for copy in "${copies[@]}"; do
    if [[ -z "$copy" ]]; then unit=finance.service; env_file=/etc/finance/finance.env
    else unit="finance@$copy.service"; env_file="/etc/finance-$copy/finance.env"; fi
    systemctl restart "$unit"
    port=$(sed -n 's/^PORT=//p' "$env_file")
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      curl -fsS "http://127.0.0.1:${port:-8787}/api/health" >/dev/null 2>&1 && break
      sleep 1
    done
    curl -fsS "http://127.0.0.1:${port:-8787}/api/health" >/dev/null || { echo "$unit did not become healthy; see: journalctl -u $unit" >&2; exit 1; }
    echo "$unit is healthy on port ${port:-8787}"
  done

  echo "Updated $before -> $(git rev-parse --short HEAD)"
}

# Read the whole script before running it: `git pull` may replace this file.
main "$@"; exit
