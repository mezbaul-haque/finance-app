# Product brief

## Purpose

Finance App is a personal finance tracker and purchase-decision helper. It should help one person understand their income, expenses, and habits, then use that context to evaluate potential purchases.

## MVP user flows

1. The owner signs in to a locally provisioned account and can install Finance on their phone from the browser.
2. They quickly record income and expenses against an account and category, with defaults for commonly used fields, and move money between their own accounts.
3. They review monthly income, spending, balance, and category totals.
4. They set category budgets and see when their spending approaches them.
5. They save a possible purchase and get AI-assisted guidance based on their recorded finances, spending habits, budget, and stated assumptions.
6. They plan for something to buy (a savings goal) and see what it takes each month.
7. The app schedules enabled reminders and prepares recurring entries for review.

## MVP scope

- Private owner access and an installable progressive web app
- Accounts, categories, income, expenses, transfers between accounts, and monthly budgets
- Transaction create, edit, delete, and filtering
- Monthly dashboard with spending-by-category insight
- Purchase-decision records and transparent, AI-assisted recommendations
- Scheduled reminders and recurring-entry automation

## Non-goals for the first release

- Bank connections or automatic transaction imports
- Shared household accounts or multi-user budgets
- Investment or tax advice
- Automated financial actions
- Predictions presented as guarantees

## Product decisions

- Start as a single-user application; every record is owned by one authenticated user.
- Default currency is BDT, stored as a three-letter currency code for future flexibility.
- The interface supports English and Bangla. The language switch is available before and after sign-in and saves the choice on the current device. Both scripts are accepted when entering amounts.
- The owner chose a fresh SQLite database on the laptop and `finance.mezbaul.bd` as the initial hostname. The server enforces record ownership. Public registration is outside the initial scope.
- Sign-in uses server-side sessions implemented in the app (scrypt passwords, hashed session tokens, HttpOnly cookie) instead of Better Auth, because there is a single owner and no signup or OAuth. Revisit if sharing with others becomes real.
- Saves carry a client request id, so retries never duplicate an entry. Recurring entries are prepared for review and are never recorded without confirmation.
- Purchase guidance is calculated locally. Any model explanation receives only an approved aggregate summary, and the provider is still undecided.
- Each person gets their own copy of Finance (own database, backups, push keys and hostname) running the shared code, not a second account in someone else's database. Code and schema changes are made once and reach every copy; records are never shared between copies. The host of a copy can technically read its database, so self-hosting stays the option for full privacy.
- Members (agreed 2026-12-23): a copy can instead hold several people, each with their own account in that copy's one database, when its environment has `FINANCE_MEMBERS=on`. The first is `finance.porichoy.tech`; `finance.mezbaul.bd` and `finance.nawsad.bd` stay single-owner. There is still no public sign-up: the owner creates a one-time invitation link (7 days) and sends it personally, and a forgotten password gets a one-time reset link (24 hours) the same way. No email is sent by the app. The owner can't be removed; a member can be removed by the owner or delete their own account, and removal deletes all their records. People are managed from Settings by that copy's owner, or by another copy's owner through a private admin listener on the same machine (`FINANCE_ADMIN_PORT`, never published through the tunnel, authenticated by a shared key). That path exposes names, emails, dates, links and the chat messages described below, never financial records. Every such action is logged with where it came from. Anyone who can sign in as the managing owner, or read that copy's env file, can manage the members; the host can read the database, as with any copy.
- Hidden chat (agreed 2027-01-01): the owner of `finance.mezbaul.bd` and each member of `finance.porichoy.tech` can exchange text messages. Nothing in the app mentions it: ten taps on the logo within five seconds open it, and an account without chat sees "Page not found". It has no address of its own, so it isn't in the browser's history. Hidden is not the same as protected: anyone holding a signed-in device who knows the gesture can read it. Outside the chat there are no notifications, sounds or unread marks, because they would reveal it. Inside, it follows the Porichoy admin's discussions: replies, reactions, emoji, edit and delete of your own messages, "Seen", typing and links. Left out because they don't suit a private one-to-one chat here: calls, mentions, forwarding, link previews and group settings. Photos and files are left out because every backup would hold a copy; adding them needs its own decision. Members can't see or message each other. Messages are kept in porichoy's database until their sender deletes them, which removes them for both, or the member's account is removed. They aren't end-to-end encrypted: the host and anyone with the admin key can read them, and deleted ones stay in older backups until those are pruned. The data export leaves them out.
- A transfer moves money between two of the owner's accounts (cash withdrawals, bKash cash-in, paying a credit card from a bank). It changes both balances, keeps the total unchanged, and is never counted as income or spending. Transfers live in their own table rather than as paired transactions, so monthly totals and budgets can't double-count them. A fee is recorded as a separate expense.
- An account can have a minimum balance (the bank won't let it go lower, such as ৳500) and can be marked restricted (it can't be cashed out and pays only where it's accepted, such as loyalty points). Spendable money is the balance above the minimum; a restricted balance isn't spendable. Purchase guidance counts spendable money minus anything owed, says how much it left out and why, and counts a restricted account only when the owner says the shop accepts it. The owner sets these per account, because the rules depend on the account type, not just the bank.
- A credit card tracks what's owed (its negative balance) and, from optional terms (limit, statement day, payment due day, minimum payment as a percentage with a floor), shows credit left, how much of the limit is used, and the current statement: what was owed on the statement date, payments since (transfers or refunds into the card), what's still due and the minimum. A short month uses its last day. The due-date reminder uses the bill-reminder switch. The app shows figures only; it doesn't advise on card use (that belongs with sourced tips).
- A savings goal has a name, a target, an optional date, and progress from either a linked account's spendable balance or an amount the owner updates. It shows the monthly amount needed for the date and an estimate at the average monthly surplus (the same averages purchase guidance uses), stated as a pace, not a promise. A goal can be checked in Decide with its details filled in.
- Tips are short quotations from published guidance, never written by the app: each is copied word for word from a page that was read and checked (with the date), links to it, and says why it's showing (a card statement due, no savings buffer, a category over budget, or a general saving tip). Bangla shows a translation marked as one, with the original available. A tip is general guidance, not advice for the person's situation, and can be hidden. New tips need a source someone has actually read; the Bangla needs review by a Bangla speaker. Preferred sources are Bangladeshi regulators and banks; the first set leans on the US Consumer Financial Protection Bureau because its pages had concrete, checkable wording.
- Agreed account roadmap (2026-12-05), one pull request each: transfers; then account limits (a bank's minimum balance, restricted balances such as loyalty or merchant-only wallets, and a "spendable" amount used by purchase guidance); then credit cards (limit, statement and due day, minimum payment, due-date reminders, available credit); then savings goals; then tips in English and Bangla from a reviewed, sourced library.
- The app is decision support only. Recommendations should cite the inputs and assumptions used.

## Monthly budget and insight decisions

- Budgets are positive BDT amounts assigned to an expense category and a calendar month. Saving replaces that category’s limit for the selected month; removal does not affect transactions or other months.
- Budget progress labels spending at 80% or more as near the limit, with separate reached and over-budget states. Categories without a budget remain visible.
- Monthly income, expenses, and net income use recorded transactions only. Transfers and opening balances are excluded; net income is not an account balance.
- Charts show category spending against limits and daily expense totals, with text tables available for the same values. No forecasts or automated financial decisions are made.
