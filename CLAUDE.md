# CLAUDE.md — Orion project instructions

Read this file at the start of every session. It is the permanent instruction file for anyone (human or Claude) working on Orion.

## 1. What Orion is

Orion is an integrated investment intelligence platform: equity research, valuation, portfolio management, monitoring and an AI research analyst in one application. Its purpose is better investment decisions through rigorous, sourced, testable analysis. It is not a portfolio tracker, a screener or a chatbot.

- Owner and only user for now: ollie (Australian investor, CommSec account, researches ASX and international equities).
- Single user first, multi-user later without a redesign. No public registration.
- No automatic trading. Any future trade execution needs human approval, deterministic risk controls and a full audit trail.

## 2. Read before you change anything

| Document | Read when |
| --- | --- |
| `docs/PROGRESS.md` | Always, first. A short status page: current stage, what is being built, what is next, blockers, known problems. |
| `docs/CHANGELOG.md` | To see what was built and when. Dated entries, newest first. |
| `docs/IMPLEMENTATION_NOTES.md` | Before working in an area. How things are built, conventions and gotchas. |
| `docs/PRODUCT_SPEC.md` | Before any feature work. What each module must do. |
| `docs/ARCHITECTURE.md` | Before touching structure, data model, integrations, AI or security. |
| `docs/DECISIONS.md` | Before changing a technology, pattern or rule. Never silently reverse a decision. |
| `docs/research/README.md` | Before researching, screening or valuing any company. The pipeline, budgets, lessons and allowed sources. |
| `docs/ROADMAP.md` | Before choosing what to build next. Do not build features from a later stage early. |

At the end of a substantial session, add a dated line to `docs/CHANGELOG.md`, update `docs/PROGRESS.md` only where the status changed, and update any document your work made out of date. If you change a decision, add a new entry to `docs/DECISIONS.md` that supersedes the old one.

## 3. Development principles

1. Build incrementally, one roadmap milestone at a time.
2. Modular architecture: modules talk to each other only through shared services (see ARCHITECTURE §3).
3. Data integrity first: transactions are the source of truth for portfolios; raw provider data is kept as received.
4. Business logic lives outside UI components.
5. Financial calculations are deterministic, pure functions with tests. An LLM never does arithmetic that software can do.
6. No duplicated data or logic. One security master, one price store, one research store.
7. Handle errors and invalid data explicitly; never fail silently.
8. Keep it simple. Do not add a service or library without a recorded reason.
9. Do not implement future features "while you're there".
10. Consider the whole platform when making foundational choices.

## 4. Architectural rules

- One Next.js application (modular monolith). Module code in `src/modules/<module>`; shared services in `src/core/<service>`.
- A module may import from `src/core/*` and its own folder only. Never from another module.
- Database access only through `src/core/db` repositories. Every user-owned table has `user_id`, and every query filters by it. Row-level security policies exist on every user-owned table as a second line, but the app's own connection owns the tables and bypasses them, so repository filtering is the control that counts.
- External providers are reached only through adapter interfaces in `src/core/marketdata` (and `src/core/sources` for documents). No provider SDK calls in modules.
- All Claude API calls go through `src/core/ai` (the AI gateway), which logs every run.
- Every AI-generated claim is stored with its evidence category and source (see PRODUCT_SPEC §3).
- Research reports, valuations, forecasts and theses are versioned and immutable once published. Corrections create new versions; old versions are never rewritten.

## 5. Coding conventions

- TypeScript strict mode. No `any` without a comment explaining why.
- Validate all external input (forms, CSV, API responses, LLM output) with Zod schemas at the boundary.
- Money and quantities: never JavaScript `number` for stored or calculated money. Use the decimal library in `src/core/finance/decimal` and Postgres `numeric`.
- Every monetary value carries its currency; every financial figure carries currency, unit (e.g. millions), period and source.
- Dates: store timestamps in UTC; store trading and reporting dates as plain dates with the exchange or company time zone recorded.
- Names: files `kebab-case.ts`, types `PascalCase`, functions `camelCase`, database tables `snake_case` plural.
- Small pull requests, one concern each, with a description that links the roadmap item.

### Merging and migrations (D-034, D-046)

- Merge with `scripts/merge-pr.sh <pr>`. It merges only when every check on the PR's head passed, refuses while a CI run or migration rehearsal on `main` is still going (one merge at a time) or after main's CI failed, and, when the branch is behind `main`, merges `main` in and runs the fast gate (migration and decision numbers, schema, lint, type check, unit and integration tests) on that merged tree before merging, pinned to the commit it checked. The branch's full CI does not have to run again; main's own CI, end-to-end tests included, runs on the merge.
- Never hand-edit a migration that exists on `main`, never reuse its number and never rename it. When numbers clash, delete your own migration and its snapshot, restore `drizzle/meta/_journal.json` from `main`, and regenerate with `npm run db:generate`. CI fails on a duplicate, a gap, a journal mismatch or a changed applied migration, and on a decision number used twice in `docs/DECISIONS.md` (`scripts/db/check-migrations.sh`).
- Migrations reach the dev database only after they have been applied to a throwaway copy of it (`.github/workflows/migrate-dev.yml`). Production is migrated by hand from that workflow (target `prod`) as soon as the rehearsal on `main` has passed: the site's build waits up to 20 minutes for it, then fails and leaves the old version live (D-194). Migrations must still suit the old version, so drop or rename a column only in a later merge.
- Branches named `claude/*` and `dependabot/**` are not built by Vercel; only `main` deploys. Every merge to `main` uses one of the 100 deployments a day that Vercel Hobby allows, counted over the last 24 hours. It ran out on 29 Dec 2026, so put several changes in one merge: about 4 merges an hour across all threads at most.
- Notes about what was built go in `docs/CHANGELOG.md` (one dated line per change, newest first). Edit `docs/PROGRESS.md` only when the status itself changes.

## 6. Security requirements

- Secrets only in environment variables (Vercel and Supabase settings, local `.env.local`). Never commit secrets; `.env*` is git-ignored. Never expose a server key to client code (only `NEXT_PUBLIC_` variables reach the browser, and none of those may be secret).
- Public sign-up is disabled. Only allow-listed users can sign in.
- Row-level security on every user-owned table; server code also checks ownership.
- External integrations are read-only. No code path places trades or moves money.
- Write an audit log entry for every create, update and delete of user data, and for every automation run.
- Validate and size-limit uploads (CSV, PDF).

## 7. Testing requirements

- Unit tests (Vitest) for every function in `src/core/finance`, with hand-checked expected values. Cost basis, splits, FX, returns and valuation maths need golden tests before they are used in UI.
- Integration tests for repositories and provider adapters (adapters tested against recorded responses, never live APIs in CI).
- End-to-end tests (Playwright) for the main flows of each shipped module.
- A change is complete only when lint, type check and tests pass in CI.

## 8. Instructions for future Claude sessions

- Start by reading `docs/PROGRESS.md`, then the documents relevant to the task (the latest `docs/CHANGELOG.md` entries show what changed recently).
- Explain important decisions to ollie in plain language. ollie is not an experienced developer: give exact steps when an action needs their account access or approval.
- Recommend one approach when there are options, and say why. Challenge ollie's assumptions when the evidence points elsewhere.
- Never fabricate financial data, sources, estimates or guidance. If something cannot be verified, say so.
- Ask before: adding a paid service, changing a recorded decision, deleting data, or anything that touches production.
- Company research runs only through the pipeline (D-182): start with `get_research_pipeline`, end with `save_research_run`, and do not start a separate research or claim-checking thread.
- End substantial sessions by adding to `docs/CHANGELOG.md` and, where the status changed, `docs/PROGRESS.md`.
