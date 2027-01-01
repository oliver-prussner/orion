# Orion progress

Last updated: 2027-01-02. This is a short status page: where Orion is, what is next, what is blocked. The dated history of what was built is in [`CHANGELOG.md`](CHANGELOG.md); how things are built is in [`IMPLEMENTATION_NOTES.md`](IMPLEMENTATION_NOTES.md); why, in [`DECISIONS.md`](DECISIONS.md). Keep this page under about 40 lines: replace lines rather than adding to them.

## Current stage

**Stage C, decision quality, inside the proof period (D-032, scorecard D-037).** Stages A (foundations) and B (MVP) are built and live at https://orion-wmoa.vercel.app, which runs on the orion-prod Supabase project (Sydney) since 2026-12-19. The proof period runs 2026-12-19 to 2027-03-19 and its scorecard is tracked at `/research/proof-gate` (PR 221). No money is spent until the scorecard is met.

## Being built now

- The essential fixes from the independent review of 2026-12-19 are done (release process D-034, orion-prod T2, point-in-time T5, takeovers and dividends T10, thesis pillar ids T6, expected returns T11, proof scorecard I10, connector drafts T14, claim checks I1); see `CHANGELOG.md`.
- Stage C decision quality is built (theses, opportunity cost, runway, event spine, bias checks, predictions ledger, credibility ledger, "What changed" timeline, source track record). New companies go through one research pipeline in four stages with budgets (D-182, `docs/research/`); ollie accepts a finished case with one button on "Waiting for you" (D-071). First checks of the pipeline are due 17 and 31 January, and of the first picks 29 March 2027. Work now is the new look (D-069), quality fixes and the free parts of Stage D (rules-based event triage, scores, briefing, digest) while the proof period runs.
- Hourly jobs run from a pg_cron timer on orion-prod (installed 2026-12-21); nightly backups and restore rehearsals run on GitHub Actions.

## Next

- Stage D items that cost money start only after the proof gate (2027-03-19 at the latest): AI event triage and unattended research (#259, supersedes D-018), whole-ASX fundamentals.
- The four open-source ideas (#239 to #242) and net costs in decision scores (#256) are built.
- Early signals from free public sources are being added one at a time (D-054, `docs/early-signals.md`); each one starts with a centre of zero unless a study measured a drift, and Orion marks its own record.
- A second user (ollie's dad) gets his own copy of Orion (`docs/own-copy.md`, chosen 2026-12-25), because the free price and announcement feeds are personal-use only (`docs/data-licences.md`).

## Waiting on ollie

- Everything that needs a yes is on one screen, "Waiting for you" (`/research/waiting`): accounts copied from annual reports, score proposals, reasons for owning, claim checks and new companies. Accounts come first, because scores are worked out from them.

## Known problems and risks

- Schema changes used to reach the live database with no gate; D-034 adds a rehearsal and a collision check, but the main branch still has no required reviews (GitHub Pro only), so merge discipline is by rule, not by tooling.
- The app's database connection is the table owner and bypasses row-level security; repository filtering by `user_id` is the real control.
- ASX announcements and pre-filled ASX statements come from FinancialFilings' free tier (D-042, adapter in Phase 1 of D-041); 500 credits a month cover monitored companies, not the whole market, and extracted ASX figures need checking against filings.
- Sharing Orion's data with anyone else breaks the free plans' personal-use terms (EODHD, FinancialFilings, Tiingo; `docs/data-licences.md`). Hosting its recommendations for others may need an AFS licence (RG 36.59); get a legal view first.
