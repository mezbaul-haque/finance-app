# Deploying Finance on the ThinkPad

Finance runs as a dedicated, unprivileged systemd service bound to `127.0.0.1:8787`. Cloudflare Tunnel publishes it at `https://finance.mezbaul.bd`. The database lives in `/var/lib/finance`, outside the checkout. Nothing here has been run yet. Follow the steps in order and stop if any check fails.

The app is reachable only while the laptop is awake and online. Reminders that fall due while it sleeps are sent at the next timer run. Reminders that are no longer relevant are dropped, not sent late.

## 1. Prepare the machine

```bash
sudo useradd --system --home /var/lib/finance --shell /usr/sbin/nologin finance
sudo install -d -o finance -g finance -m 0700 /var/lib/finance /var/lib/finance/backups
sudo install -d -o root -g finance -m 0750 /etc/finance
sudo install -d -o root -g root -m 0755 /opt/finance
node --version   # must be 24 or later
```

## 2. Install a reviewed build

Deploy only a commit that has been reviewed and merged.

```bash
sudo git clone https://github.com/<owner>/finance-app.git /opt/finance/app   # or rsync a clean checkout
cd /opt/finance/app
sudo npm ci
sudo npm run build
sudo npm prune --omit=dev
```

## 3. Configure

```bash
sudo cp deploy/finance.env.example /etc/finance/finance.env
node server/cli.ts vapid-keys            # paste the keys into the env file
sudo editor /etc/finance/finance.env
sudo chown root:finance /etc/finance/finance.env && sudo chmod 0640 /etc/finance/finance.env
```

## 4. Create the owner account

This creates the database and the single owner. You'll be asked for a password of at least 10 characters. Public sign-up does not exist.

```bash
sudo -u finance env $(sudo cat /etc/finance/finance.env | xargs) NODE_ENV=production \
  node server/cli.ts create-owner --email <your email> --name <your name>
```

## 5. Verify backup and restore before going live

```bash
sudo -u finance env $(sudo cat /etc/finance/finance.env | xargs) NODE_ENV=production node server/cli.ts backup
sudo -u finance env $(sudo cat /etc/finance/finance.env | xargs) NODE_ENV=production node server/cli.ts verify /var/lib/finance/backups/<newest file>
# Restore drill into a scratch path (never the live file while the service runs):
sudo -u finance env FINANCE_DB_PATH=/var/lib/finance/restore-drill.sqlite NODE_ENV=production \
  node server/cli.ts restore /var/lib/finance/backups/<newest file>
sudo -u finance rm /var/lib/finance/restore-drill.sqlite*
```

The row counts printed by the backup and by the restore must match.

To restore for real: `sudo systemctl stop finance`, run `restore` with the live `FINANCE_DB_PATH`, then `sudo systemctl start finance`. The replaced file is kept as `finance.sqlite.pre-restore-<time>`.

## 6. Start the services

```bash
sudo cp deploy/finance.service deploy/finance-jobs.service deploy/finance-jobs.timer \
        deploy/finance-backup.service deploy/finance-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now finance finance-jobs.timer finance-backup.timer
curl -s http://127.0.0.1:8787/api/health          # {"ok":true}
```

## 7. Publish through Cloudflare Tunnel

Add the ingress rule from `deploy/cloudflared-config.example.yml` to the tunnel's config, route `finance.mezbaul.bd` to the tunnel, and restart `cloudflared`. Then check:

- `https://finance.mezbaul.bd` shows the sign-in screen.
- After signing in, the session cookie is `Secure; HttpOnly; SameSite=Lax`.
- Install it on a phone, turn on notifications in Settings, and send a test.

## Updating

```bash
cd /opt/finance/app && sudo git pull && sudo npm ci && sudo npm run build && sudo npm prune --omit=dev
sudo -u finance env $(sudo cat /etc/finance/finance.env | xargs) NODE_ENV=production node server/cli.ts backup
sudo systemctl restart finance
```

Migrations run automatically on start, inside a transaction, and each runs only once.
