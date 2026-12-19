# Orion progress

Last updated: 2026-12-19. This is a short status page: where Orion is, what is next, what is blocked. The dated history of what was built is in [`CHANGELOG.md`](CHANGELOG.md); how things are built is in [`IMPLEMENTATION_NOTES.md`](IMPLEMENTATION_NOTES.md); why, in [`DECISIONS.md`](DECISIONS.md). Keep this page under about 40 lines: replace lines rather than adding to them.

## Current stage

**Stage C, decision quality, inside the proof period (D-032, scorecard D-037).** Stages A (foundations) and B (MVP) are built and live at https://orion-wmoa.vercel.app, which still runs on the orion-dev Supabase project. The proof period runs 2026-12-19 to 2027-03-19 and its scorecard is tracked at `/research/proof-gate` (PR 221). No money is spent until the scorecard is met.

## Being built now

- Essential fixes from the independent review of 2026-12-19 (approved by ollie): release process and migration rehearsal (D-034, this change); a separate production Supabase project (T2); point-in-time rows for statements and corporate actions (T5); per-parcel takeover roll-over and ex-date dividends (T10, done in PR 228); stable ids for thesis pillars (T6, PR 212); a sounder expected-return method and prediction resolution (T11); a realistic proof scorecard (I10, done in D-037); connector writes as drafts only (T14); claims verified against fetched sources (I1).
- Stage C decision quality: theses with kill criteria, opportunity cost, cash runway and the event spine (PR 212); the proof-of-value tracker (PR 221); explorer valuation methods on valuation versions (#198 part 2); the last bias check (#197) once theses are structured.

## Next

- Intelligence and scoring Phase 1 (D-041): FinancialFilings feed, quality and opportunity scores with history, signals, alert levels.

- Stage D proactive intelligence starts only after the gate: scheduled research through Claude scheduled tasks on ollie's subscription, event triage, ASX announcements by free CommSec alert emails if their terms allow, discovery over whole-ASX fundamentals (the first paid item, about US$60 a month, needs ollie's approval).
- Decide, with ollie, whether the remaining review recommendations (the non-essential ones) are adopted.

## Waiting on ollie

- Make `main` the repository's default branch (GitHub, Settings, General, Default branch). Until then GitHub never runs the nightly backup or the hourly job runner on their schedules (`docs/backup-and-restore.md`).
- Approve moving the live site from `orion-dev` to the new `orion-prod` project (copy of the data, then a Vercel setting change; `docs/deploy-vercel.md`).
- Install the Gmail Apps Script for contract notes (Settings, "Contract notes from Gmail") and add the Orion connector in Claude; both after the Vercel daily deploy limit resets.
- Add the three web-push `VAPID_*` variables to Vercel (D-027) to turn on push notifications.

## Known problems and risks

- Schema changes used to reach the live database with no gate; D-034 adds a rehearsal and a collision check, but the main branch still has no required reviews (GitHub Pro only), so merge discipline is by rule, not by tooling.
- Claims in research are never verified against their sources (fixing under I1); statements and corporate actions are overwritten in place rather than kept point-in-time (fixing under T5).
- The app's database connection is the table owner and bypasses row-level security; repository filtering by `user_id` is the real control.
- ASX announcements and pre-filled ASX statements come from FinancialFilings' free tier (D-042, adapter in Phase 1 of D-041); 500 credits a month cover monitored companies, not the whole market, and extracted ASX figures need checking against filings.
- Any future multi-user use needs business data licences and a legal check on financial advice rules.
