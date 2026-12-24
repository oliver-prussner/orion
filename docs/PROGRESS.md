# Orion progress

Last updated: 2026-12-24. This is a short status page: where Orion is, what is next, what is blocked. The dated history of what was built is in [`CHANGELOG.md`](CHANGELOG.md); how things are built is in [`IMPLEMENTATION_NOTES.md`](IMPLEMENTATION_NOTES.md); why, in [`DECISIONS.md`](DECISIONS.md). Keep this page under about 40 lines: replace lines rather than adding to them.

## Current stage

**Stage C, decision quality, inside the proof period (D-032, scorecard D-037).** Stages A (foundations) and B (MVP) are built and live at https://orion-wmoa.vercel.app, which runs on the orion-prod Supabase project (Sydney) since 2026-12-19. The proof period runs 2026-12-19 to 2027-03-19 and its scorecard is tracked at `/research/proof-gate` (PR 221). No money is spent until the scorecard is met.

## Being built now

- The essential fixes from the independent review of 2026-12-19 are done (release process D-034, orion-prod T2, point-in-time T5, takeovers and dividends T10, thesis pillar ids T6, expected returns T11, proof scorecard I10, connector drafts T14, claim checks I1); see `CHANGELOG.md`.
- Stage C decision quality is built (theses, opportunity cost, runway, event spine, bias checks, predictions ledger, credibility ledger, "What changed" timeline, source track record). Work now is quality fixes and the free parts of Stage D (rules-based event triage, scores, briefing, digest) while the proof period runs.
- Hourly jobs run from a pg_cron timer on orion-prod (installed 2026-12-21); nightly backups and restore rehearsals run on GitHub Actions.

## Next

- Stage D items that cost money start only after the proof gate (2027-03-19 at the latest): AI event triage and unattended research (#259, supersedes D-018), whole-ASX fundamentals.
- The four open-source ideas (#239 to #242) are built. Next free work: net brokerage and crystallised tax in decision scores (#256).
- A second user (ollie's dad): the isolation guard, licence-holder rule (D-053) and steps are done (#368). The free price and announcement feeds are personal-use only (`docs/data-licences.md`), so ollie is choosing between his own copy (`docs/own-copy.md`) and a per-person price store on ollie's Orion (#117). The RLS-enforcing connection (#258) applies only to the shared option.

## Waiting on ollie

- Type the value of the GitHub Actions secret `SEC_USER_AGENT` (page open in Browser 1). Until then the SEC data set, backtest and provider-evaluation workflows stop before downloading.
- Choose how a second user gets Orion (decision card in the Stage C/D thread).

## Known problems and risks

- Schema changes used to reach the live database with no gate; D-034 adds a rehearsal and a collision check, but the main branch still has no required reviews (GitHub Pro only), so merge discipline is by rule, not by tooling.
- The app's database connection is the table owner and bypasses row-level security; repository filtering by `user_id` is the real control.
- ASX announcements and pre-filled ASX statements come from FinancialFilings' free tier (D-042, adapter in Phase 1 of D-041); 500 credits a month cover monitored companies, not the whole market, and extracted ASX figures need checking against filings.
- Sharing Orion's data with anyone else breaks the free plans' personal-use terms (EODHD, FinancialFilings, Tiingo; `docs/data-licences.md`). Hosting its recommendations for others may need an AFS licence (RG 36.59); get a legal view first.
