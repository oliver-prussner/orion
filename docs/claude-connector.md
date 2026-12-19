# Orion connector for Claude

The Orion connector (decision D-031, issue #186) lets Claude, in ollie's own Claude chats, read Orion's data and save research drafts. It is a remote MCP server at `/api/mcp` on the Orion deployment, signed in through Supabase Auth's OAuth 2.1 server.

## What it can do

| Tool | What it does | Writes |
| --- | --- | --- |
| `get_portfolio` | Accounts and holdings valued at the latest stored prices | No |
| `search_securities` | Find listings in the security master | No |
| `list_research` | Every research report and version | No |
| `get_research` | One version in full, claims with evidence category and source | No |
| `get_valuations` | Saved DCF versions with bear, base and bull values | No |
| `get_journal` | Theses, decisions and notes for a security | No |
| `list_watchlists` | Watchlists with items and last closes | No |
| `get_research_instructions` | Orion's research template, checklist and JSON Schema | No |
| `save_research_draft` | Checks a research file and saves it as a draft | Draft only |
| `get_statements_instructions` | How to copy a company's statements from its annual report into Orion's statements file (#188) | No |
| `save_statements` | Checks a statements file and stores the statements as company-reported figures | Statements only |

Tools never change transactions, publish research or trade. Figures come from Orion's stored data and finance library as exact decimal strings. Tool code lives in `src/core/ai/tools`; API-driven runs will reuse the same definitions.

## How sign-in works

1. Claude calls `/api/mcp` without a token and gets `401` with a pointer to `/.well-known/oauth-protected-resource/api/mcp`.
2. That document names Supabase Auth (`<project>.supabase.co/auth/v1`) as the authorization server. Claude registers itself there (dynamic client registration) and sends ollie's browser to Supabase.
3. Supabase sends the browser to Orion's consent page, `/oauth/consent?authorization_id=…`. If ollie is not signed in to Orion, the sign-in page returns there afterwards.
4. ollie chooses Allow; Orion records it in the audit log (`connector_grants`) and Supabase returns a code to Claude, which exchanges it for an access token.
5. Every `/api/mcp` call carries that token. Orion accepts it only if Supabase verifies it, it was issued to an OAuth client (`client_id` claim, so a browser session token is refused), the email is on `ORION_ALLOWED_EMAILS`, and the person already has an Orion user row.

## One-time setup

In the Supabase dashboard for the project Orion uses:

1. Authentication > OAuth Server: turn the OAuth 2.1 server on (beta, free on all plans; connector sign-ins count as monthly active users).
2. Set the Authorization Path to `/oauth/consent` (the Site URL must be Orion's address).
3. Allow dynamic client registration (Claude registers itself). Supabase advises watching the registered clients under Authentication > OAuth Apps.
4. Recommended: asymmetric JWT signing keys, so tokens can be checked against the public key.
5. Redirect URLs should allow `<Orion address>/auth/confirm?next=…` so an email sign-in can return to the consent page.

Then in Claude: Settings > Connectors > Add custom connector, paste `<Orion address>/api/mcp`, connect, sign in and Allow. Settings in Orion shows the exact address.

## Not yet

- No in-app chat screen; conversations stay in Claude until API spend is approved (D-018).
- No DCF what-if tool yet (`run_dcf`); valuation versions are read-only through the connector.
