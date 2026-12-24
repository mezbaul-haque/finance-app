#!/usr/bin/env bash
# Sets up the porichoy copy of Finance (finance.porichoy.tech) with members, managed
# from finance.mezbaul.bd. Follows "Additional copies" in docs/deployment.md, plus
# the member settings. See "A copy with members" there.
#
# This is the script that created porichoy on 2026-12-24, kept as the record of that
# setup and as a template for another copy with members (change the four values below,
# and step 6 if a different copy should manage it). It refuses to run when the copy
# already exists, so running it again changes nothing.
#
# Run in a terminal:  sudo bash /opt/finance/app/deploy/setup-porichoy.sh
# It stops at the first problem. No secret is printed.
set -euo pipefail

NAME=porichoy
PORT=8791
ADMIN_PORT=8792
DOMAIN=finance.porichoy.tech
APP=/opt/finance/app
NODE=/opt/finance/node/bin/node
CLI=$APP/deploy/finance-cli
step() { printf '\n== %s\n' "$*"; }

[[ $(id -u) == 0 ]] || { echo "Run it with sudo."; exit 1; }
[[ -t 0 ]] || { echo "Run it in a terminal: it asks for the porichoy owner's password."; exit 1; }
if id "finance-$NAME" &>/dev/null || [[ -e /etc/finance-$NAME ]]; then echo "The $NAME copy already exists. Nothing changed."; exit 1; fi
if ss -ltn | grep -qE ":($PORT|$ADMIN_PORT)\b"; then echo "Port $PORT or $ADMIN_PORT is in use. Nothing changed."; exit 1; fi
if grep -q '^FINANCE_REMOTE_ADMIN' /etc/finance/finance.env; then echo "/etc/finance/finance.env already manages another copy. Nothing changed."; exit 1; fi
grep -q 'FINANCE_MEMBERS' "$APP/deploy/finance.env.example" || { echo "The installed Finance is older than the members release. Wait for the update."; exit 1; }

read -rp "Email for your porichoy owner account (it can be the same as on mezbaul): " OWNER_EMAIL
read -rp "Your name (optional): " OWNER_NAME

step "1/7 System user and folders"
useradd --system --home "/var/lib/finance-$NAME" --shell /usr/sbin/nologin "finance-$NAME"
install -d -o "finance-$NAME" -g "finance-$NAME" -m 0700 "/var/lib/finance-$NAME" "/var/lib/finance-$NAME/backups"
install -d -o root -g "finance-$NAME" -m 0750 "/etc/finance-$NAME"
install -m 0640 -o root -g "finance-$NAME" /dev/null "/etc/finance-$NAME/finance.env"

step "2/7 Environment: own push keys, members on, private admin port"
KEYS=$("$NODE" "$APP/server/cli.ts" vapid-keys 2>/dev/null | grep -E '^VAPID_(PUBLIC|PRIVATE)_KEY=')
ADMIN=$("$NODE" "$APP/server/cli.ts" admin-token 2>/dev/null)
HASH=$(sed -n 's/^FINANCE_ADMIN_TOKEN_SHA256=//p' <<<"$ADMIN")
TOKEN=$(sed -n 's/^FINANCE_REMOTE_ADMIN_TOKEN=//p' <<<"$ADMIN")
[[ ${#HASH} == 64 && ${#TOKEN} -ge 32 ]] || { echo "Couldn't make the admin key."; exit 1; }
{ grep -vE '^(VAPID_|# )' "$APP/deploy/finance.env.example" | grep -v '^#$' \
    | sed -e "s#^FINANCE_DB_PATH=.*#FINANCE_DB_PATH=/var/lib/finance-$NAME/finance.sqlite#" \
          -e "s#^FINANCE_BACKUP_DIR=.*#FINANCE_BACKUP_DIR=/var/lib/finance-$NAME/backups#" \
          -e "s#^PORT=.*#PORT=$PORT#" -e "s#^APP_ORIGIN=.*#APP_ORIGIN=https://$DOMAIN#"
  echo "$KEYS"
  echo "VAPID_SUBJECT=https://$DOMAIN"
  echo "# Members, managed here and from finance.mezbaul.bd. Never put $ADMIN_PORT in the tunnel config."
  echo "FINANCE_MEMBERS=on"
  echo "FINANCE_ADMIN_PORT=$ADMIN_PORT"
  echo "FINANCE_ADMIN_TOKEN_SHA256=$HASH"
} > "/etc/finance-$NAME/finance.env"
unset KEYS ADMIN HASH
grep -cE '^(FINANCE_DB_PATH|PORT|APP_ORIGIN|VAPID_PUBLIC_KEY|VAPID_PRIVATE_KEY|FINANCE_MEMBERS|FINANCE_ADMIN_PORT|FINANCE_ADMIN_TOKEN_SHA256)=.' "/etc/finance-$NAME/finance.env" \
  | grep -qx 8 || { echo "The porichoy env file is incomplete."; exit 1; }
echo "Wrote /etc/finance-$NAME/finance.env"

step "3/7 Porichoy owner account (asks for a password, at least 10 characters)"
"$CLI" --copy "$NAME" create-owner --email "$OWNER_EMAIL" ${OWNER_NAME:+--name "$OWNER_NAME"}

step "4/7 Backup, verify and restore drill"
"$CLI" --copy "$NAME" backup
NEWEST=$(ls -t "/var/lib/finance-$NAME/backups" | grep '\.sqlite$' | head -1)
"$CLI" --copy "$NAME" verify "/var/lib/finance-$NAME/backups/$NEWEST"
sudo -u "finance-$NAME" bash -c 'set -a; . "$1"; set +a; export FINANCE_DB_PATH="$2"; cd /opt/finance/app && NODE_ENV=production /opt/finance/node/bin/node server/cli.ts restore "$3"' \
  _ "/etc/finance-$NAME/finance.env" "/var/lib/finance-$NAME/restore-drill.sqlite" "/var/lib/finance-$NAME/backups/$NEWEST"
sudo -u "finance-$NAME" bash -c 'rm -f "$1"*' _ "/var/lib/finance-$NAME/restore-drill.sqlite"
echo "Restore drill done: the row counts above should match the backup's."

step "5/7 Start porichoy, its reminders and its nightly backups"
systemctl daemon-reload
systemctl enable --now "finance@$NAME" "finance-jobs@$NAME.timer" "finance-backup@$NAME.timer"
for _ in $(seq 1 15); do curl -fs "http://127.0.0.1:$PORT/api/health" >/dev/null && break; sleep 1; done
echo "health: $(curl -s "http://127.0.0.1:$PORT/api/health")"
echo "admin port without the key (want 401): $(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$ADMIN_PORT/admin/people")"
ss -ltn | grep -E ":$ADMIN_PORT\b" | grep -q '127.0.0.1:' || { echo "The admin port isn't on 127.0.0.1 only. Stop and check."; exit 1; }

step "6/7 Let finance.mezbaul.bd manage porichoy's members"
cp -p /etc/finance/finance.env "/etc/finance/finance.env.before-$NAME"
printf '\n# Manage finance.porichoy.tech members from this owner account (added %s).\nFINANCE_REMOTE_ADMIN_URL=http://127.0.0.1:%s\nFINANCE_REMOTE_ADMIN_TOKEN=%s\n' "$(date -I)" "$ADMIN_PORT" "$TOKEN" >> /etc/finance/finance.env
unset TOKEN
systemctl restart finance
for _ in $(seq 1 15); do curl -fs http://127.0.0.1:8787/api/health >/dev/null && break; sleep 1; done
echo "mezbaul health: $(curl -s http://127.0.0.1:8787/api/health)"

step "7/7 Tunnel: route $DOMAIN to port $PORT (never $ADMIN_PORT)"
cp -p /etc/cloudflared/config.yml "/etc/cloudflared/config.yml.before-$NAME"
sed -i "s#^  - service: http_status:404#  - hostname: $DOMAIN\n    service: http://127.0.0.1:$PORT\n  - service: http_status:404#" /etc/cloudflared/config.yml
grep -q "$ADMIN_PORT" /etc/cloudflared/config.yml && { cp -p "/etc/cloudflared/config.yml.before-$NAME" /etc/cloudflared/config.yml; echo "The admin port ended up in the tunnel config; restored it."; exit 1; }
cloudflared tunnel --config /etc/cloudflared/config.yml ingress validate
cloudflared tunnel --config /etc/cloudflared/config.yml ingress rule "https://$DOMAIN"
systemctl restart cloudflared

printf '\nDone. Next: the DNS record for %s (Claude adds it), then sign in at https://%s.\n' "$DOMAIN" "$DOMAIN"
