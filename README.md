# Finance

A private personal finance app. It lets you record an expense on your phone in a few seconds, shows where your money stands, reminds you about bills, and checks how a purchase would fit your recorded finances.

It is decision support from your own data, not financial advice.

## What it does

- **English and Bangla.** Use the **বাংলা / English** switch on the sign-in screen or in the app header. Finance remembers the choice on the current device, formats dates and amounts for the selected language, and accepts Bangla digits in amount fields.
- **Quick entry.** The amount field is ready as soon as the app opens. Expense, today's date, and your last-used account are the defaults, and your most-used categories are one tap away. Saves are idempotent: a retried save after a network failure never creates a duplicate. After saving, only the affected totals update.
- **Activity.** Filter by month, type, category, account, or text. Edit or delete any entry.
- **Insights.** Monthly income, spending, and net; per-category budgets with 80%, reached, and over states; and charts with table alternatives. Charts load only on this screen.
- **Plan.** Recurring bills and income with advance reminders. Due entries wait for you to confirm or skip them. Repeating patterns in your history are suggested as rules for review.
- **Decide.** A local calculation of how a purchase fits your funds, the bills due in the next 30 days, and your savings buffer. It lists the averages it used, the gaps in your history, and its assumptions. AI explanations are not connected yet. The screen shows the exact summary that would be sent.
- **Installable PWA** with opt-in Web Push, quiet hours, per-rule mute, and once-per-event delivery.

## Stack

React 19, TypeScript, Vite, Tailwind CSS, and Recharts. Fastify on Node 24 with the built-in `node:sqlite`. Amounts are stored as integer poisha. Sign-in uses scrypt password hashing and server-side sessions in an HttpOnly cookie. Each copy has one locally provisioned owner and no public sign-up; a copy with members (`FINANCE_MEMBERS=on`) also has people the owner invited. Reminders are sent with `web-push`, scheduled by a systemd timer. The PWA is built with `vite-plugin-pwa` and a custom service worker.

## Run it locally

Requires Node 24 or later.

```bash
npm install
cp .env.example .env.server.local          # then edit; keep it out of git (*.local is ignored)
npm run finance -- vapid-keys              # optional: paste into .env.server.local to try notifications
npm run finance -- create-owner --email you@example.com
npm run build && npm start                 # http://127.0.0.1:8787
```

For a test account with synthetic history, use a separate `FINANCE_DB_PATH` and run `npm run finance -- seed-demo --email <that account>`.

Development with hot reload: `npm run dev:server` in one terminal and `npm run dev` in another (http://127.0.0.1:5173, proxying `/api`).

## Administration

`npm run finance -- <command>`: `create-owner`, `set-password`, `backup`, `verify <file>`, `check`, `restore <file>`, `jobs`, `vapid-keys`, `seed-demo`, and for a copy with members `invite`, `reset-link` and `admin-token`. Deployment, updates (`deploy/update.sh`), additional copies for other people, backups, and Cloudflare Tunnel are covered in [docs/deployment.md](docs/deployment.md).

## Checks

```bash
npm run lint
npm run build                               # type-checks app, server, service worker and tests
npm test                                    # unit + API tests (node:test), incl. tests/monthlyInsights.test.mjs
npm run test:e2e                            # Playwright + axe at phone and desktop sizes, against the built app
```

## Project context

Start with [AGENTS.md](AGENTS.md), [the product brief](docs/product.md), and [the current state](docs/current-state.md). The original Supabase migration is kept in `supabase/migrations/` for history only; the app no longer uses Supabase.
