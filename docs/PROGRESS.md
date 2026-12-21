# Orion progress

Last updated: 2026-12-22. This is a short status page: where Orion is, what is next, what is blocked. The dated history of what was built is in [`CHANGELOG.md`](CHANGELOG.md); how things are built is in [`IMPLEMENTATION_NOTES.md`](IMPLEMENTATION_NOTES.md); why, in [`DECISIONS.md`](DECISIONS.md). Keep this page under about 40 lines: replace lines rather than adding to them.

## Current stage

**Stage C, decision quality, inside the proof period (D-032, scorecard D-037).** Stages A (foundations) and B (MVP) are built and live at https://orion-wmoa.vercel.app, which runs on the orion-prod Supabase project (Sydney) since 2026-12-19. The proof period runs 2026-12-19 to 2027-03-19 and its scorecard is tracked at `/research/proof-gate` (PR 221). No money is spent until the scorecard is met.

## Being built now

- The essential fixes from the independent review of 2026-12-19 are done (release process D-034, orion-prod T2, point-in-time T5, takeovers and dividends T10, thesis pillar ids T6, expected returns T11, proof scorecard I10, connector drafts T14, claim checks I1); see `CHANGELOG.md`.
- Stage C decision quality is built (theses, opportunity cost, runway, event spine, bias checks, predictions ledger, credibility ledger, "What changed" timeline, source track record). Work now is quality fixes and the free parts of Stage D (rules-based event triage, scores, briefing, digest) while the proof period runs.
- Hourly jobs run from a pg_cron timer on orion-prod (installed 2026-12-21); nightly backups and restore rehearsals run on GitHub Actions.

## Next

- Stage D items that cost money start only after the proof gate (2027-03-19 at the latest): AI event triage and unattended research (#259, supersedes D-018), whole-ASX fundamentals.
- Waiting on ollie's go-ahead: four free ideas from open-source projects (#239 figure audit, #240 weighted classifications, #241 SEC data sets, #242 median of three forecasts).
- Before any second user: the RLS-enforcing app connection (#258) and the multi-user review (#117).

## Waiting on ollie

- Sign in to the live site again after the move to `orion-prod` (same email link or passkey) and re-add the Orion connector in Claude with the new client ID (`docs/claude-connector.md`).
- Install the Gmail Apps Script for contract notes (Settings, "Contract notes from Gmail") and add the Orion connector in Claude; both after signing in on the moved site.

## Known problems and risks

- Schema changes used to reach the live database with no gate; D-034 adds a rehearsal and a collision check, but the main branch still has no required reviews (GitHub Pro only), so merge discipline is by rule, not by tooling.
- The app's database connection is the table owner and bypasses row-level security; repository filtering by `user_id` is the real control.
- ASX announcements and pre-filled ASX statements come from FinancialFilings' free tier (D-042, adapter in Phase 1 of D-041); 500 credits a month cover monitored companies, not the whole market, and extracted ASX figures need checking against filings.
- Any future multi-user use needs business data licences and a legal check on financial advice rules.
