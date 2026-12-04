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
sudo tar -xJf node-$V-linux-x64.tar.xz -C /opt/finance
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

```bash
cd /opt/finance/app && sudo git pull --ff-only
sudo env PATH=/opt/finance/node/bin:/usr/bin:/bin npm ci
sudo env PATH=/opt/finance/node/bin:/usr/bin:/bin npm run build
sudo env PATH=/opt/finance/node/bin:/usr/bin:/bin npm prune --omit=dev
finance-cli backup
sudo systemctl restart finance
```

Migrations run automatically on start, inside a transaction, and each runs only once.
