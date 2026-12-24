# Adding a second user

How to give someone else (first: ollie's dad) their own account on ollie's Orion, and how their own Claude uses it through the connector (issue #368). Each person has their own portfolio, watchlists, research, theses, automations and alerts. Nobody sees anyone else's.

## Before inviting anyone

- **Isolation test.** Every repository that holds a user's rows has an integration test with two users, and `tests/unit/user-isolation-coverage.test.ts` fails if a new one doesn't (PR 373). It must pass on `main`.
- **Licences.** These rule out sharing for now (`docs/data-licences.md`). FinancialFilings data and credits stay with the licence holder, the first account (ollie), as its personal-use terms require (D-053). EODHD's free plan bans showing its prices to anyone else. A second account on ollie's Orion would therefore have no prices until the price store keeps each person's own key's data apart. Until then, the free and licence-safe way is for them to run their own copy (`docs/own-copy.md`).
- **No advice.** Orion gives research and analysis, not personal financial advice. The second user decides for themselves, as ollie does.

## Invite them (once, about 10 minutes)

1. **Allow-list.** In Vercel (project `orion`, Settings > Environment Variables, Production), add their email to `ORION_ALLOWED_EMAILS`, separated from ollie's by a comma. The change takes effect at the next production deploy, which every merge to `main` triggers.
2. **Invite.** In Supabase, project `orion-prod`, go to Authentication > Users > Invite user and enter the same email. Public sign-up stays off.
3. **First sign-in.** They open the invite email on the device and browser they will use, sign in, and Orion creates their user row (audited as "first sign-in"). Supabase's free plan sends about 2 emails an hour and only the newest link works, so send one invite and wait for it.
4. **Passkey.** In Settings they add a passkey so later sign-ins don't need an email. Passkeys work only on the production address, not on a preview.

## What they set up in their own Orion

- **CommSec trades.** They import their CommSec transactions CSV on Portfolio. For new trades by email, they create their own inbox key in Settings > "Contract notes from Gmail" and install the Apps Script in their own Gmail. Each key is tied to its owner, so their notes land only in their account.
- **Alerts on their phone.** They turn on push in Settings on each device. Subscriptions belong to the person who added them.
- **Investment policy and automations.** Their own, starting from the suggested defaults.

Scheduled jobs already work for each user. Valuations, predictions, picks, theses, email conversion and automations run separately for everyone who has data. The ASX pre-screen and FinancialFilings announcements run for the licence holder only (D-053).

## Their own Claude, through the connector

They add Orion to their own Claude account, not ollie's:

1. In Claude, go to Settings > Connectors > Add custom connector. Paste the Orion address followed by `/api/mcp` (Settings in Orion shows it). In Advanced settings, paste the client ID of the "Claude" OAuth app (`docs/claude-connector.md`, One-time setup) and leave the secret empty.
2. Connect, sign in to Orion with their own email or passkey, and choose Allow.

Every tool call carries their own token, and Orion accepts it only for an allow-listed email with an Orion user row. Every read and draft is scoped to that user's id, so their Claude sees only their portfolio and research, and ollie's Claude sees only ollie's. Drafts their Claude saves wait for them to confirm in Orion. The OAuth client is shared, so `ORION_CONNECTOR_CLIENT_IDS` doesn't change.

## Removing someone

Take their email off `ORION_ALLOWED_EMAILS`. From the next deploy, every request and connector call is refused, even with a valid session. Deleting their data is a separate step that needs ollie's approval (CLAUDE.md §8).
