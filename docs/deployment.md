# Deploying Finance on the ThinkPad

Finance runs as a dedicated, unprivileged systemd service bound to `127.0.0.1:8787`. Cloudflare Tunnel publishes it at `https://finance.mezbaul.bd`. The database lives in `/var/lib/finance`, outside the checkout. Follow the steps in order and stop if any check fails.

The app is reachable only while the laptop is awake and online. Reminders that fall due while it sleeps are sent at the next timer run. Reminders that are no longer relevant are dropped, not sent late.

Finance uses its own Node 24 in `/opt/finance/node`, so it doesn't depend on, or change, any other Node on the machine.

## 1. Prepare the machine

```bash
sudo useradd --system --home /var/lib/finance --shell /usr/sbin/nologin finance
sudo install -d -o finance -g finance -m 0700 /var/lib/finance /var/lib/finance/backups
sudo install -d -o root -g finance -m 0750 /etc/finance
sudo install -d -o root -g root -m 0755 /opt/finance
```

Install Node 24 from the official tarball, after checking it against the published checksums:

```bash
V=v24.23.0   # or the newest v24 from https://nodejs.org/dist/
cd /tmp && curl -fsSLO https://nodejs.org/dist/$V/node-$V-linux-x64.tar.xz && curl -fsSLO https://nodejs.org/dist/$V/SHASUMS256.txt
grep " node-$V-linux-x64.tar.xz\$" SHASUMS256.txt | sha256sum -c -   # must print OK
sudo tar -xJf node-$V-linux-x64.tar.xz -C /opt/finance --no-same-owner   # root must own it: root and every copy run it
sudo ln -sfn /opt/finance/node-$V-linux-x64 /opt/finance/node
/opt/finance/node/bin/node --version   # v24.x
```

## 2. Install a reviewed build

Deploy only a commit that has been reviewed and merged into `main`.

```bash
sudo git clone https://github.com/mezbaul-haque/finance-app.git /opt/finance/app
cd /opt/finance/app
sudo env PATH=/opt/finance/node/bin:/usr/bin:/bin npm ci
sudo env PATH=/opt/finance/node/bin:/usr/bin:/bin npm run build
sudo env PATH=/opt/finance/node/bin:/usr/bin:/bin npm prune --omit=dev
```

## 3. Configure

```bash
sudo cp /opt/finance/app/deploy/finance.env.example /etc/finance/finance.env
sudo chown root:finance /etc/finance/finance.env && sudo chmod 0640 /etc/finance/finance.env
```

Generate the Web Push keys from any checkout (no database needed), and paste the three lines into the env file:

```bash
/opt/finance/node/bin/node /opt/finance/app/server/cli.ts vapid-keys
sudo editor /etc/finance/finance.env
```

Administration commands run as the `finance` user with the production environment. Define this helper in the shell you use for the remaining steps:

```bash
finance-cli() {
  sudo -u finance bash -c 'set -a; . /etc/finance/finance.env; set +a; cd /opt/finance/app && NODE_ENV=production exec /opt/finance/node/bin/node server/cli.ts "$@"' finance-cli "$@"
}
```

## 4. Create the owner account

This creates the database and the single owner. You'll be asked for a password of at least 10 characters. Public sign-up does not exist.

```bash
finance-cli create-owner --email <your email> --name <your name>
```

## 5. Verify backup and restore before going live

```bash
finance-cli backup
sudo ls -t /var/lib/finance/backups | grep '\.sqlite$' | head -1   # the newest file
finance-cli verify /var/lib/finance/backups/<newest file>
# Restore drill into a scratch path (never the live file while the service runs):
sudo -u finance bash -c 'set -a; . /etc/finance/finance.env; set +a; export FINANCE_DB_PATH=/var/lib/finance/restore-drill.sqlite; cd /opt/finance/app && NODE_ENV=production /opt/finance/node/bin/node server/cli.ts restore "$1"' _ /var/lib/finance/backups/<newest file>
sudo -u finance bash -c 'rm -f /var/lib/finance/restore-drill.sqlite*'
```

The row counts printed by the backup and by the restore must match.

Backups run nightly and before each update. The folder keeps the newest 30, plus the last one of each of the newest 30 days. A removed member's records stay in older backups until those are pruned, and restoring an older backup brings them back.

`finance-cli check` reads the live database without changing it, or a backup if you name one. It checks integrity and that no record points at another person's account, category or rule, and prints counts only. For another copy: `sudo /opt/finance/app/deploy/finance-cli --copy <name> check`.

To restore for real: `sudo systemctl stop finance`, run `finance-cli restore <file>`, then `sudo systemctl start finance`. The replaced file is kept as `finance.sqlite.pre-restore-<time>`.

## 6. Start the services

```bash
cd /opt/finance/app
sudo cp deploy/finance.service deploy/finance-jobs.service deploy/finance-jobs.timer \
        deploy/finance-backup.service deploy/finance-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now finance finance-jobs.timer finance-backup.timer
curl -s http://127.0.0.1:8787/api/health          # {"ok":true}
```

Nothing else may be listening on port 8787 (for example a local review server).

## 7. Publish through Cloudflare Tunnel

The first command opens a browser: sign in to Cloudflare and choose the `mezbaul.bd` zone.

```bash
cloudflared tunnel login
cloudflared tunnel create finance                       # prints the tunnel id
cloudflared tunnel route dns finance finance.mezbaul.bd
sudo install -d -m 0755 /etc/cloudflared
sudo install -m 0600 ~/.cloudflared/<TUNNEL-ID>.json /etc/cloudflared/
sudo cp /opt/finance/app/deploy/cloudflared-config.example.yml /etc/cloudflared/config.yml
sudo editor /etc/cloudflared/config.yml                 # replace both <TUNNEL-ID> placeholders
sudo cloudflared service install
sudo systemctl enable --now cloudflared
```

Then check:

- `https://finance.mezbaul.bd` shows the sign-in screen.
- After signing in, the session cookie is `Secure; HttpOnly; SameSite=Lax`.
- Install it on a phone, turn on notifications in Settings, and send a test.

## Updating

Every copy on this machine runs the same code from `/opt/finance/app`, and updates are automatic: merging into `main` is the only step. `finance-update.timer` checks GitHub every 15 minutes and runs `deploy/update.sh`, which:

1. Stops quietly if `main` hasn't moved, or if this exact commit already failed here.
2. Clones the new commit into `/opt/finance/staging`, then installs, builds and runs `npm test` on a copy of it as the unprivileged `finance-build` user. Packages and tests can't read any copy's data or settings while they run there, and can write only to their own folder. Root adds the built files to its own clone of the source. The running copies are untouched. If anything fails, nothing changes and the commit is remembered as failed until a newer one is merged.
3. Backs up every copy's database.
4. Swaps the new build into `/opt/finance/app` (the previous one stays in `/opt/finance/app.previous`), refreshes any installed systemd unit whose file changed, restarts every copy and checks its health. If a copy is unhealthy, it swaps the previous version back and restarts again.

Schema changes ship as new files in `server/migrations/`; each copy applies them to its own database when it restarts. Migrations are additive, so a rollback keeps working with a database that has already been migrated. Records are never copied between copies.

Merging is deploying: review changes before merging. A restart interrupts each copy for a few seconds.

Watch updates with `journalctl -u finance-update`. Run one now with `sudo /opt/finance/app/deploy/update.sh`, or add `--force` to rebuild the current commit or retry one that failed.

### The build user (once)

Updates need it. Without it, `update.sh` stops before changing anything and says so in `journalctl -u finance-update`.

```bash
sudo useradd --system --user-group --home-dir /nonexistent --shell /usr/sbin/nologin finance-build
```

This protects the build only. The installed app still runs with each copy's data, so only reviewed changes should reach `main`: keep the branch protected on GitHub.

After creating it, rebuild the current version once to confirm the build works. If it fails, the running app stays as it is.

```bash
sudo /opt/finance/app/deploy/update.sh --force
```

### Turning on automatic updates (once)

Bring the installed copy's scripts up to date first. `update.sh` backs up each copy with the installed `deploy/finance-cli`, which older installs don't have. The forced run then rebuilds and restarts from the same commit:

```bash
sudo git -C /opt/finance/app pull --ff-only
sudo /opt/finance/app/deploy/update.sh --force
cd /opt/finance/app
sudo cp deploy/finance-update.service deploy/finance-update.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now finance-update.timer
systemctl list-timers finance-update.timer --no-pager
```

Run admin commands with `sudo /opt/finance/app/deploy/finance-cli <command>`, or with `--copy <name> <command>` for an additional copy.

## Additional copies (for example, for Nawsad)

An additional copy is a separate Finance with its own owner, system user, database, backups, push keys, port and hostname. It shares only the code. Its data is invisible to the other copies through the app. Whoever has `sudo` on this machine can still read its database file, so the person using it is trusting the host. For data the host can't read, run a copy on a machine they control by following steps 1 to 7 there.

Set `NAME`, `PORT` (unused, and not 8788, which the browser tests use) and `DOMAIN` for the copy:

```bash
NAME=nawsad; PORT=8790; DOMAIN=finance.nawsad.bd
sudo useradd --system --home /var/lib/finance-$NAME --shell /usr/sbin/nologin finance-$NAME
sudo install -d -o finance-$NAME -g finance-$NAME -m 0700 /var/lib/finance-$NAME /var/lib/finance-$NAME/backups
sudo install -d -o root -g finance-$NAME -m 0750 /etc/finance-$NAME
sudo install -m 0640 -o root -g finance-$NAME /dev/null /etc/finance-$NAME/finance.env
KEYS=$(/opt/finance/node/bin/node /opt/finance/app/server/cli.ts vapid-keys 2>/dev/null | grep -E '^VAPID_(PUBLIC|PRIVATE)_KEY=')
{ grep -v '^VAPID_' /opt/finance/app/deploy/finance.env.example \
    | sed -e "s#^FINANCE_DB_PATH=.*#FINANCE_DB_PATH=/var/lib/finance-$NAME/finance.sqlite#" \
          -e "s#^FINANCE_BACKUP_DIR=.*#FINANCE_BACKUP_DIR=/var/lib/finance-$NAME/backups#" \
          -e "s#^PORT=.*#PORT=$PORT#" -e "s#^APP_ORIGIN=.*#APP_ORIGIN=https://$DOMAIN#"
  echo "$KEYS"; echo "VAPID_SUBJECT=https://$DOMAIN"; } | sudo tee /etc/finance-$NAME/finance.env >/dev/null
unset KEYS

sudo /opt/finance/app/deploy/finance-cli --copy $NAME create-owner --email <their email> --name "<their name>"
sudo /opt/finance/app/deploy/finance-cli --copy $NAME backup

cd /opt/finance/app
sudo cp deploy/finance@.service deploy/finance-jobs@.service deploy/finance-jobs@.timer \
        deploy/finance-backup@.service deploy/finance-backup@.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now finance@$NAME finance-jobs@$NAME.timer finance-backup@$NAME.timer
curl -s http://127.0.0.1:$PORT/api/health          # {"ok":true}
```

Publish it through the same tunnel when the hostname's zone is in the same Cloudflare account as the tunnel. Add a rule above the final `http_status:404` line in `/etc/cloudflared/config.yml`:

```yaml
  - hostname: finance.nawsad.bd
    service: http://127.0.0.1:8790
```

Then add a proxied DNS record in that zone: `CNAME finance → <TUNNEL-ID>.cfargotunnel.com`. `cloudflared tunnel route dns` creates records only in the zone chosen at `tunnel login`, so add this one in the dashboard. Restart the tunnel with `sudo systemctl restart cloudflared`. If the zone is in a different Cloudflare account, it needs its own tunnel created from that account, as below.

### A tunnel from the copy owner's Cloudflare account

Use this when the copy's domain is in someone else's Cloudflare account (as `nawsad.bd` is). It runs as its own service next to `cloudflared`, which keeps running throughout.

`tunnel login` writes `~/.cloudflared/cert.pem` and won't overwrite yours, so move yours aside and put it back. In the browser, sign in to **their** account and choose **their** zone:

```bash
cd ~/.cloudflared
mv cert.pem cert-mezbaul.pem
cloudflared tunnel login
mv cert.pem cert-$NAME.pem
mv cert-mezbaul.pem cert.pem

export TUNNEL_ORIGIN_CERT=~/.cloudflared/cert-$NAME.pem
cloudflared tunnel create finance-$NAME            # prints the tunnel id
cloudflared tunnel route dns finance-$NAME $DOMAIN
unset TUNNEL_ORIGIN_CERT
```

Install it as `cloudflared-$NAME.service`:

```bash
ID=<TUNNEL-ID>
sudo install -d -m 0755 /etc/cloudflared-$NAME
sudo install -m 0600 ~/.cloudflared/$ID.json /etc/cloudflared-$NAME/
sudo tee /etc/cloudflared-$NAME/config.yml >/dev/null <<EOF
tunnel: $ID
credentials-file: /etc/cloudflared-$NAME/$ID.json

ingress:
  - hostname: $DOMAIN
    service: http://127.0.0.1:$PORT
  - service: http_status:404
EOF
sudo tee /etc/systemd/system/cloudflared-$NAME.service >/dev/null <<EOF
[Unit]
Description=Cloudflare Tunnel for $DOMAIN
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=/usr/bin/cloudflared --no-autoupdate --config /etc/cloudflared-$NAME/config.yml tunnel run
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now cloudflared-$NAME
curl -s https://$DOMAIN/api/health                 # {"ok":true}
```

Then delete `~/.cloudflared/cert-$NAME.pem` and `~/.cloudflared/$ID.json`: the service uses its own copy in `/etc/cloudflared-$NAME/`, and the cert can manage tunnels and DNS across their whole account. Log in again the same way if their tunnel or DNS needs changing later.
