# Quote desk

A web service that turns plans, hand sketches, photos, spreadsheets and e-mails into priced quotes. Each customer company has its own account, people, price list and quotes. Screens are in Slovak, Czech and English; quotes also in German.

- **AI reads, code calculates.** The AI returns dimensions, formulas and item codes. It never receives or sets a price. All arithmetic is in `public/engine.js`, which has no AI and no network, and the server repeats it before a quote can go out.
- **Unclear means stopped.** Missing, estimated or hard-to-read numbers, sums that do not add up, unknown items and assumptions must each be settled by a person.

## Try it on your computer

Needs Node.js 22 or newer.

    npm ci
    npm run try

Open http://127.0.0.1:8099. This copy uses a stand-in instead of the AI: every document gives the same example reading. E-mails are not sent; read them at http://127.0.0.1:8099/test/mail.

## Put it online

[![Deploy on Railway](https://railway.com/button.svg)](https://railway.com/deploy/PxPG6z)

The button asks for your e-mail and an Anthropic API key and sets up the storage and web address itself.

**Railway by hand:** new project from this repository, attach a volume at `/data`, generate a domain, open it. A page tells you the two settings to paste. Steps in [docs/LAUNCH.md](docs/LAUNCH.md#railway).

**Your own server:** see [docs/LAUNCH.md](docs/LAUNCH.md). In short: a small server with Docker, a domain, an Anthropic API key and an e-mail account, then `docker compose up -d --build`.

## Tests

    npm test                 # calculations, accounts, separation of companies, allowance, billing, restore
    npm run test:browser     # the whole customer journey; needs Python with Playwright
    node scripts/evaluate.js ./jobs    # reading accuracy on your own old jobs, with the live AI

## Where things are

| Path | What |
|---|---|
| `server/app.js` | accounts, quotes, reading jobs, billing, operator page, upkeep |
| `server/ai.js` | the reading instructions and the calls to the AI |
| `server/pages.js` | sales page, terms, privacy, data-processing agreement |
| `public/engine.js` | all calculations, shared by browser and server |
| `public/app.js`, `files.js`, `paper.js` | screens, opening documents, the printed quote |
| `public/i18n.js` | all words in three languages |

## Limits to know

- One running copy only: the database is a file. Enough for hundreds of companies on one server; more would need PostgreSQL.
- Spreadsheets are opened with SheetJS 0.18.5, the last version on npm, which has known weaknesses with hostile files. It therefore runs in an isolated, time-limited worker in the user's own browser and never on the server.
