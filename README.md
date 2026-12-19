# Orion

Investment research, valuation and portfolio management for one investor (for now).

Start with [`CLAUDE.md`](CLAUDE.md) and [`docs/PROGRESS.md`](docs/PROGRESS.md) (status), then [`docs/CHANGELOG.md`](docs/CHANGELOG.md) (what was built, newest first). The specification, architecture, roadmap and decisions are in [`docs/`](docs/).

## Run it on your computer

You need [Node.js](https://nodejs.org/) 24 (LTS) and Git.

```sh
git clone https://github.com/oliver-prussner/orion.git
cd orion
npm install
npm run dev
```

Then open http://localhost:3000.

## Checks

| Command | What it does |
| --- | --- |
| `npm run lint` | Code style and module-boundary rules |
| `npm run typecheck` | TypeScript type check |
| `npm test` | Unit tests (Vitest) |
| `npm run test:e2e` | Browser tests (Playwright). First run `npx playwright install chromium` |
| `npm run check` | Lint, type check and unit tests together |

GitHub Actions runs all of these, plus a production build, on every pull request.

## Layout

```
src/app/       routes and the app shell (navigation)
src/modules/   one folder per module; modules never import each other
src/core/      shared services (database, finance, market data, AI...) — added from milestone A2
src/lib/       small generic helpers
tests/         unit and end-to-end tests
docs/          the project documents
```
