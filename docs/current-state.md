# Current state

Last updated: 2027-01-01

## Status

The SQLite rebuild is merged into `main` through three stacked pull requests (#1 server, sign-in, quick entry and PWA; #2 recurring entries and reminders; #3 purchase guidance). It is deployed at `https://finance.mezbaul.bd` on the ThinkPad, with additional copies at `https://finance.nawsad.bd` and `https://finance.porichoy.tech`. Porichoy is the first copy with members, managed from `finance.mezbaul.bd` (see "A copy with members" in `docs/deployment.md`). Supabase is no longer used by the app. The original migration in `supabase/migrations/` is kept for history.

## Completed

- **Server:** Fastify on Node 24 with `node:sqlite` (WAL mode, foreign keys, numbered migrations applied once inside a transaction). BDT amounts are integer poisha, and dates are local `YYYY-MM-DD` in `Asia/Dhaka`. Every query is scoped to the signed-in user.
- **Sign-in:** one owner, created with `npm run finance -- create-owner`. There is no public sign-up route. Passwords use scrypt. Sessions are random tokens stored only as SHA-256 hashes, in an HttpOnly, SameSite=Lax cookie (Secure in production) with a 30-day idle and 180-day absolute limit. Attempts are counted before the password is checked and throttled per email and per address. Over HTTPS the cookie is `__Host-finance_session`. A password change or reset ends other sessions, waiting reset links and other devices' notifications. Writes must carry an allowed `Origin`. API responses are `no-store`, and pages send a strict CSP.
- **Quick entry:** the amount field is usable before data loads. Defaults are expense, today and the last-used account, with the six most-used categories as chips. Each draft has a client request id: a retry returns the stored record (no duplicates), and double taps send one request. The save response carries the affected month totals, balances and category budgets, so nothing else reloads. Saved entries can be undone. Recent list, edit and delete are included.
- **Transfers** between the owner's accounts: a third mode in quick entry, shown in Recent and as a "Transfers" view in Activity (filter by month, by either account and by note), editable and deletable. Balances are opening balance + income − expenses + transfers in − transfers out. Monthly totals, budgets and insights ignore transfers.
- **Account limits:** a minimum balance and a restricted flag (with where it can be used) per account. Settings shows what's spendable, and Decide counts only spendable money minus what's owed, listing what it left out.
- **Credit cards:** optional terms per card (limit, statement and due days, minimum payment rule, reminder). Home shows each card's owed amount, credit left, limit used and the current statement with payments since; a due-date reminder is queued once per statement.
- **Savings goals** on Plan: target, optional date, progress from a linked account or by hand, the monthly amount needed, an estimate at the average surplus, and "Check in Decide".
- **Tips** on Home: verbatim quotes from checked sources (`src/lib/tips.ts`), chosen by what's in the records, with the source link and a hide button; Bangla translations are marked as such.
- **Activity** filters and pagination. **Insights:** monthly totals, inline per-category budgets, copying last month's budgets, and Recharts charts loaded only on that screen, with a table alternative.
- **Plan:** recurring rules (weekly, monthly or yearly, keeping their anchor day). Due entries wait for confirm or skip, and confirming is idempotent per due date. Suggestions come from three or more similar months of history and can be dismissed.
- **Reminders:** opt-in Web Push (VAPID) for bill reminders, budget alerts at 80% and 100% (a jump straight to 100% sends one alert), and due-entry reviews. Each event is queued once, by a unique key, and sent at most once through a claim step. Notifications respect quiet hours, a master mute, per-type switches and per-rule mute. Events expire when no longer relevant. The scheduler is `server/cli.ts jobs`, run by a systemd timer.
- **Decide:** a local calculation in `src/lib/purchase.ts` covering available funds, bills due within 30 days, the savings buffer, averages from up to three complete months, an estimated saving-up time, and projected headroom by a target date. It reports the gaps and assumptions it used. The AI explanation endpoint returns "not configured", and the screen shows the exact aggregate summary that would be shared.
- **PWA:** manifest, PNG and maskable icons, Apple touch icon, and a service worker that precaches static files. The service worker never handles `/api/` and also handles push and notification clicks. An install prompt (Android) and Home Screen steps (iPhone) are in Settings.
- **Operations:** verified backups via SQLite's backup API, plus integrity and row-count checks, restore with the previous file kept, a JSON export, and systemd units and a tunnel config in `deploy/`. Steps are in `docs/deployment.md`.
- **Removed:** the Supabase SDK and client, the signup UI, the old dashboard, scaffold assets, `better-auth` (left over from the stopped install), `autoprefixer` and `postcss`.

## Validation (2026-12-04)

- `npm run lint`: no warnings. `npm run build`: type-checks the app, server, service worker and tests. Recharts is in its own chunk, so quick entry loads only the main bundle (about 72 kB gzipped).
- `npm test`: 23 passing, split by feature (`server`, `recurring`, `purchases`, `lib`, `monthlyInsights`). They cover sign-in and throttling, no sign-up route, origin checks, idempotent saves, cross-user isolation, budgets, recurring confirmation, reminder dedupe, quiet hours and mutes, purchase calculations, and backup and restore.
- `npm run test:e2e`: 30 Playwright checks across Pixel 7 and desktop sizes, split by feature (`app`, `plan`, `decide`), plus a 320 px no-sideways-scroll check over every screen in the navigation. They cover sign-in, quick entry, a dropped-response retry, double taps, edit and delete, every screen, service-worker and manifest checks, and axe (no serious or critical issues).
- Local production build, 4× CPU slowdown, 80 ms round trip: open to amount field ready about 80–150 ms, open to entry data loaded about 170–250 ms, Save to confirmed about 90 ms. These are loopback figures; measure again through the tunnel on a real phone.

## Next agreed steps

1. Review the Bangla translations of the tips, and add Bangladeshi sources (Bangladesh Bank's financial literacy material couldn't be read as text yet).
2. Try porichoy end to end in a browser: invite a test address from `finance.mezbaul.bd`, join on `finance.porichoy.tech`, check the records stay separate, then remove it. Then invite people.
3. Before inviting people beyond friends: encrypted off-site backups and a short privacy note. Later: email sending, two-factor sign-in, and the VPS move.
4. Merge #17, which keeps the card browser test's payment due date ahead of today. It fails from the 21st to the end of every month, but `npm test` and deploys aren't affected.
5. Choose the AI provider and approve the summary fields before wiring `/api/purchases/explain`.
6. Optional later: offline expense writes (queued drafts that reuse their request id).

### Security check (2026-12-24)

A check of security, cookies, caches and the database before more people join porichoy. No way was found for one person to read or change another's records. Fixes, in order:

1. **Sign-in and sessions.** Password guesses sent at the same time no longer pass the limit. The sign-in and origin checks follow the matched route, so an encoded address (`/%61pi/...`) gets them too. The cookie is bound to its host (`__Host-`), so everyone signs in once more after this update. HSTS is sent over HTTPS, 404s aren't cached, and logs leave out query strings. The app names its device after loading (`/api/push/device`), so the next person on a shared device stops the previous person's reminders there.

2. **Reminders.** An error in one person's records or one notification is logged and skipped, so everyone else's reminders still go out; the job then exits with an error so `systemctl` shows it. Push addresses must belong to Google, Mozilla, Apple or Microsoft, sends time out after 10 seconds, and a jobs run after 5 minutes. "Send a test" handles only your own notifications.

3. **Database, backups and updates.** A save is on disk before the app confirms it (`synchronous = FULL`), and two processes can't apply the same migration twice. A backup taken while someone saves is taken again instead of failing. Backups keep the newest 30 plus the last of each of the newest 30 days. `check` confirms that no record points at another person's account, category or rule; every backup runs it too. Removing a member also deletes their invitation, and finished links are pruned a month after they expire. A page left open across an update reloads itself when a screen file is gone, and a broken screen shows a message instead of a blank page.

4. **Automatic updates.** New versions are installed, built and tested as the unprivileged `finance-build` user in a sandbox instead of as root. The user is created once (`docs/deployment.md`); without it, updates stop safely. The check also found `/opt/finance/node` owned by the login user instead of root, so any program running as that user could have changed the Node that root runs. Fix once with `sudo chown -R root:root /opt/finance/node-v*`; the guide now unpacks it as root's.

`main` on GitHub now needs a pull request and refuses force pushes, for the owner too. Still open: off-site backups, and telling members that removed records stay in older backups for a while.

### Change log

- **2026-12-04** — Added an English/Bangla switch with a device-local preference, localized screens and number/date formats, and support for Bangla digits in amount inputs.
- **2026-12-04** — Adopted the Porichoy and Kawsar review workflow and recorded the proposed SQLite migration and hosting plan.
- **2026-12-04** — Recorded the owner's fresh-start and private-access decisions and the potential reuse path for the finance calculations.
- **2026-12-04** — Confirmed `finance.mezbaul.bd` as the initial deployment hostname.
- **2026-12-04** — Recorded the personal app priorities and revised the proposed stack for installability, purchase guidance, and scheduled reminders.
- **2026-12-04** — Rebuilt the app on SQLite and Fastify with private owner sign-in, quick entry, an installable PWA, recurring entries and reminders, and local purchase guidance. Supabase was removed from the running app. Our own session sign-in replaced the proposed Better Auth.
- **2026-12-04** — Split the rebuild into three stacked pull requests in the handoff's build order, based on the unmerged Supabase commits so their history and the original migration are kept.
- **2026-12-05** — Merged #1, #2 and #3 into `main` in order with merge commits.
- **2026-12-05** — Deployment prep: Finance gets its own Node 24 in `/opt/finance/node` (the system Node is v22 and `/usr/bin/node` doesn't exist), the guide sources the env file instead of `xargs`, adds Cloudflare Tunnel setup, and backups are written as single self-contained files.
- **2026-12-05** — Deployed at `https://finance.mezbaul.bd`. Added systemd template units, `deploy/update.sh` and `deploy/finance-cli` so additional people (first: Nawsad at `finance.nawsad.bd`) get their own copy with a separate database, sharing the code and its updates. `finance-update.timer` deploys a new `main` within 15 minutes, after its tests pass, with backups first and automatic rollback if a copy is unhealthy.
- **2026-12-06** — The phone tab bar shows short Bangla labels (যোগ, সারাংশ, সিদ্ধান্ত) where the full name doesn't fit; the full name stays the link's accessible name. A browser check fails if any tab label is cut off at 320, 360 or 390 px in either language.
- **2026-12-06** — Added transfers between accounts (migration `0002_transfers.sql`, `/api/transfers`, quick entry, Recent and Activity). Backups now count only tables that exist, so a backup taken before a migration still verifies. Pinned the reminder test's clock to midday, because quiet hours ending at 23:59 made it fail in the last minute of each day, which would also have blocked an automatic deploy.
- **2026-12-06** — Added account limits (migration `0003_account_limits.sql`): minimum balance and restricted balances, a spendable amount in Settings, and purchase guidance that counts only spendable money. Added `scripts/check-bangla.ts`, run by `npm test`, which fails when interface text has no Bangla translation.
- **2026-12-06** — Added credit cards (migration `0004_credit_cards.sql`): card terms, statement and minimum-payment figures on Home, card figures in every response that changes a card, and due-date reminders.
- **2026-12-06** — Added savings goals (migration `0005_goals.sql`, `/api/goals`, a "Saving for" section on Plan, Decide prefilled from a goal). The Plan header button is now "Add recurring entry".
- **2026-12-06** — Added tips: seven verbatim quotes from the CFPB and SBAC Bank pages, checked on this date, with a hide button (stored in `dismissed_suggestions`, no migration).
- **2026-12-06** — Set up Nawsad's copy at `finance.nawsad.bd` (port 8790) with its own tunnel from his Cloudflare account, and documented that procedure in `docs/deployment.md`.
- **2026-12-07** — Home’s Recent expense and income rows show when each entry was added or last updated in the device’s local time, separately from the transaction date. The edit dialog also shows the last saved edit when there is one.
- **2026-12-23** — The credit card browser check sets the payment due day to tomorrow instead of the 20th. It had failed from the 21st to the end of every month.
- **2026-12-23** — Agreed plan for a third copy at `finance.porichoy.tech` with invited members in one shared database, managed from `finance.mezbaul.bd` and from porichoy's own owner account. The other two copies stay single-owner. First step: a cross-user isolation review. Every query and every referenced account or category is checked against the signed-in user; `tests/isolation.test.ts` covers reads, edits and deletes by id, lists and exports, writes that point at another user's ids, reminder delivery, and that deleting a user removes all their rows. Signing out now also unsubscribes that device from notifications, so a shared device stops getting the previous person's reminders.
- **2026-12-23** — Members on the server (migration `0006_members.sql`, off unless `FINANCE_MEMBERS=on`): roles, one-time invitation and reset links stored as hashes, `/api/links/*` for joining, `/api/admin/*` for the owner, `/api/account/password` (every copy) and `/api/account/delete` (members), a private admin listener (`server/admin.ts`) and a proxy (`/api/remote-admin/*`) so another copy's owner can manage the members, an `admin_actions` log, and the CLI commands `invite`, `reset-link` and `admin-token`. `create-owner` now refuses only when an owner exists. The screens come in the next pull request.
- **2026-12-24** — Member screens: `/join` (set up an account, or choose a new password, from a one-time link; the token is moved out of the address bar straight away), a People panel in Settings (invite with a copy/share link shown once, pending links with Revoke, people with Reset link and Remove, both behind your password), and a Your account card (change password; members can delete their account). The same People panel serves porichoy's own owner (`/api/admin`) and a managing copy (`/api/remote-admin`). The sign-in footer now says accounts are by invitation only. Browser tests run two extra copies (`scripts/e2e-members-server.ts`, ports 18789, 18790 and the admin port 18798). The new text adds about 3 kB gzipped to the main bundle through the Bangla dictionary; the screens themselves load on demand.
- **2026-12-24** — Merged #16, #18 and #19 and deployed them to both copies; the update backed up both databases first and applied migration `0006`. Set up `finance.porichoy.tech` with `deploy/setup-porichoy.sh`: user `finance-porichoy`, port 8791, private admin port 8792, members on, managed from `finance.mezbaul.bd`. The backup and restore drill matched. It shares the existing tunnel (same Cloudflare account), and a proxied CNAME was added in the `porichoy.tech` zone. The public health check, the admin port's 401 without the key, and its loopback-only binding were all checked.
- **2027-01-01** — Added the hidden chat between mezbaul's owner and porichoy's members (migration `0007_chat.sql`, `server/routes/chat.ts`, `src/screens/Chat.tsx`). Messages are stored in porichoy's database. Mezbaul reaches them through the existing private admin listener, so there are no new settings. An open chat refreshes every 5 seconds.
- **2027-01-01** — The hidden chat opens with ten taps instead of five, and no longer has an address, so the browser's history doesn't record it. Leaving the screen, reloading or signing out closes it.
- **2027-01-01** — Chat screen rebuilt after the Porichoy admin's discussions (migration `0008_chat_features.sql`, `src/screens/chat/`): the message box stays at the bottom, phones use the whole screen above the keyboard, and messages can be answered, reacted to, edited and copied. An open conversation asks for news every 2 seconds and gets the messages again only when something changed. Chat requests are no longer written to the server log, except problems.

## Known constraints

- The app and reminders are available only while the laptop is awake and online.
- On iPhone, notifications work only after Finance is added to the Home Screen (iOS 16.4 or later).
- `npm audit` reports 4 moderate advisories in `workbox-build`'s `glob` and `minimatch`. These are used only at build time by `vite-plugin-pwa`; the fix would downgrade the plugin.
- `node:sqlite` prints an "experimental" warning on Node 24.
- `.env.local` still holds the old Supabase values and is no longer read. It can be deleted.
