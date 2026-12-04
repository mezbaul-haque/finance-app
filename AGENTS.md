# Working in this repository

Before changing code, read `README.md`, `docs/product.md`, and `docs/current-state.md`. Then inspect `git status` and recent commits. Treat those files as the durable project context; update them when a material product or implementation decision changes.

## Workflow

- Agree on a plan with the owner before starting changes larger than a small fix. Flag changes to the agreed product scope before building them.
- Keep changes on short-lived branches with one focused task per pull request. The owner reviews and merges. Never push directly to the default branch.
- Merging into `main` deploys automatically: within about 15 minutes every Finance copy on the ThinkPad updates, after `npm test` passes (see `docs/deployment.md`). Treat a merge as a production release, and keep migrations additive so a rollback still works.
- Agree with the owner before introducing a dependency. Record material decisions in the project docs and add a dated entry to `docs/current-state.md`.
- Keep development and production data separate. Preserve existing records and verify a backup and restore before changing the production database. Use test data for browser checks.
- Run the relevant checks before handoff. For changes to user flows, check the built app in a browser at phone and desktop widths.
- Local workflow references are in `.reference-projects/porichoy-website` and `.reference-projects/kawsar-portfolio` when available. This repository's own instructions define the Finance App scope and setup.

## Stack and commands

- React 19, TypeScript, Vite, Tailwind CSS, and Recharts (loaded only on Insights)
- Fastify on Node 24 with `node:sqlite`; migrations in `server/migrations/`
- Owner-only sign-in with server-side sessions; owner created with `npm run finance -- create-owner`
- `vite-plugin-pwa` with a custom service worker in `sw/`; reminders via `web-push` and a systemd timer
- `npm run lint` checks linting
- `npm run build` type-checks and creates a production build
- `npm test` runs unit and API tests; `npm run test:e2e` runs Playwright browser checks

## Engineering rules

- Keep personal financial data scoped to the authenticated user.
- Do not expose secrets (VAPID private key, env files) or commit `*.local` env files.
- Make migrations additive. Do not alter an already-applied migration; create a new one instead.
- Store money as integer poisha and calendar dates as local `YYYY-MM-DD` strings.
- Use the shared types in `src/lib/api-types.ts` at the API boundary.
- Prefer small, focused changes. Preserve unrelated work in a dirty working tree.
- Test relevant changes with lint and build before handoff.

## Product guardrails

- This app provides decision support, not professional financial advice.
- Recommendations must be explainable from the user's recorded data and stated assumptions.
- Never present a recommendation as guaranteed or silently make a financial decision for the user.

## New-chat prompt

Use this in a new coding-agent chat:

> Read `README.md`, `AGENTS.md`, `docs/product.md`, and `docs/current-state.md`. Inspect `git status` and recent commits. Summarize your understanding before changing code, then implement the next agreed task.
