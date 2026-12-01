# GoComet: British Auction for freight RFQs

A small RFQ (Request for Quotation) system for freight shipments where suppliers compete in a **British auction**.
Suppliers keep lowering their price. If a bid lands near the end and meets the RFQ's trigger, the close time moves forward.
The auction always ends by the forced close time.

- **Backend:** Node.js, Express 5, PostgreSQL (`pg`)
- **Frontend:** React 19, React Router, Vite, plain CSS, hand-made SVG charts
- **Docs:** [High-level design](docs/HLD.md) · [Database schema and ER diagram](docs/SCHEMA.md)

> Branches: `postgres` is this PostgreSQL version. `main` is the earlier SQLite version.

## Features

- Create an RFQ with British auction on or off: bid start, bid close, forced close, pickup date, X, Y and the trigger type
- Three extension triggers: any new bid, any rank change, or an L1 change in the last X minutes
- Supplier quotes with carrier, freight / origin / destination charges, transit time and quote validity
- Live ranking (L1, L2, ...) shown as a "price race", plus a quote details table
- Price history chart per supplier with extension markers
- Full bid history and an activity log with every extension and its reason
- Auction list with status tabs, sorting, search and live progress bars
- Overview dashboard: live auctions, bids per hour, status breakdown, supplier participation, results
- Countdown that follows the server clock, toasts for bids, extensions and closes

## Requirements

- **Node.js 22.12 or newer** (tested on Node 24.14) and npm
- **PostgreSQL 14+**. For local work you do not need to install it: `npm run db:local` starts one for you.

## Run it locally

```bash
# 1. Install dependencies
npm run setup

# 2. Create backend/.env from the example (it already points to the local database below)
cp backend/.env.example backend/.env

# 3. In a separate terminal: start a local PostgreSQL (keeps running, data in backend/data/pg)
npm run db:local --prefix backend

# 4. Load sample data (also runs the migrations)
npm run seed

# 5. Build the frontend and start the server
npm run build
npm start
```

Open http://localhost:4000. The Express server serves both the API and the built frontend.

To use your own PostgreSQL instead, skip step 3 and set `DATABASE_URL` in `backend/.env`.

### Development mode (hot reload)

```bash
npm run dev:api    # API on http://localhost:4000, restarts on file changes
npm run dev:web    # Vite on http://localhost:5173, sends /api calls to port 4000
```

## Environment variables

They go in `backend/.env` (see `backend/.env.example`). Never commit `.env`.

| Variable | Default | What it does |
|---|---|---|
| `DATABASE_URL` | none (required) | PostgreSQL connection string, e.g. `postgres://user:pass@host:5432/db` |
| `DATABASE_SSL` | auto | `true` or `false`. Auto uses SSL for hosted databases and no SSL for `localhost` or Render's internal hostnames |
| `PORT` | `4000` | Port for the API and the built frontend |
| `CLOSE_CHECK_INTERVAL_MS` | `2000` | How often the server records auctions that just ended |
| `FRONTEND_DIST` | `../frontend/dist` | Built frontend folder. If missing, only the API is served |
| `TEST_DATABASE_URL` | none | Tests only: an existing PostgreSQL to test against (needs permission to create databases) |

## Migrations and sample data

Migrations are plain SQL files in `backend/src/db/migrations/`. They run automatically when the server or the seed script starts. A PostgreSQL advisory lock stops two processes from migrating at once. To run them by hand:

```bash
npm run migrate --prefix backend
```

Sample data:

```bash
npm run seed          # loads sample data, only if the database is empty
npm run seed:reset    # deletes ALL data first, then loads the sample data
```

The data in `backend/seed/sampleData.js` is made up (real company and city names, invented prices). Times are relative to when you run the seed, so the live auctions are live right after seeding. The seed replays each bid through the real bidding code with a fake clock, so every rank change and extension comes from the actual auction logic.

| RFQ | Shows |
|---|---|
| RFQ-2026-1001 | Live, closes in about 20 min, already extended once by an L1 change |
| RFQ-2026-1002 | Live for about 3 days, "any rank change" trigger |
| RFQ-2026-1003 | Live for about 14 days, "any new bid" trigger |
| RFQ-2026-1004 | Upcoming, starts tomorrow |
| RFQ-2026-1005 | Force closed: 3 extensions, the last one capped, then a bid that could not extend |
| RFQ-2026-1006 | Closed after one L1-change extension |
| RFQ-2026-1007 | Closed, rank changes happened before the window so no extension |
| RFQ-2026-1008, 1009 | Standard RFQs (no auction), for comparison on the dashboard |
| RFQ-2026-1010 | Closed after two rank-change extensions |

## Tests

```bash
npm test
```

`backend/scripts/test.js` starts a throwaway PostgreSQL (or uses `TEST_DATABASE_URL`), creates a migrated template database, and runs `node --test`. Every test gets its own copy of the template database, so tests never share data. 27 tests in 4 files:

- `auctionRules.test.js`: ranking and tie-breaks, status at every boundary, trigger window edges, each trigger type, capping at the forced close
- `auctionService.test.js`: validation, bid rules, a bid exactly at the close time, each trigger type end to end, consecutive extensions up to the forced close, close events written once, duplicate `clientBidId`, BIGINT/DATE types, and the database's own `CHECK` and foreign key rules
- `api.test.js`: the full flow over HTTP, health check, dashboard numbers and error responses
- `concurrency.test.js`: two connection pools fire 40 bids at the same auction at the same time; checks exactly 3 extensions, an unbroken chain of close times, nothing past the forced close and correct stored ranks

## Deploy on Render

`render.yaml` is a Render Blueprint for this branch. It creates a free PostgreSQL database and a web service and connects them.

1. In Render: **New + → Blueprint**.
2. Pick the repo and the **`postgres`** branch, then **Apply**.
3. Wait for the build. The start command runs migrations, reloads fresh demo data, and starts the server.
4. Check `https://<your-service>.onrender.com/api/health`.

The Blueprint runs in **demo mode**: `npm run seed:reset` on every start, so after the free instance wakes up the live auctions are always running again (anything created on the live site is cleared at the next restart). For data that persists, change the start command to `npm run seed && npm start`.

No secrets are in the repo. `DATABASE_URL` comes from the Render database. Notes: free web services sleep after about 15 minutes idle, and Render's free PostgreSQL expires after a limited time (see Render's current free plan terms).

## How the extension works (short version)

For every accepted bid, inside one database transaction:

1. `SELECT ... FOR UPDATE` locks the RFQ row, so bids on the same auction run one at a time (other auctions are not blocked).
2. The bid is rejected if bidding has not started, or if `now >= current close`.
3. The bid is rejected if the supplier is not invited or the new total is not lower than their last one.
4. The ranking is worked out before and after the bid.
5. If `current close - X <= now < current close`, the trigger is checked: any new bid, any rank change, or an L1 change.
6. New close = `min(current close + Y, forced close)`. The extension and its reason are saved and logged.

More detail, with a worked example, is in [docs/HLD.md](docs/HLD.md#auction-extension-rules).

## Project layout

```
backend/
  src/
    app.js                  Express routes and error handling
    server.js               Runs migrations, starts the server and the close checker
    config.js               Environment variables
    validation.js           Input checks for suppliers, RFQs and bids
    db/                     Connection pool, transactions, migrations
    services/
      auctionRules.js       Pure rules: ranking, status, triggers
      auctionService.js     Database work: RFQs, bids, extensions, dashboard
  scripts/                  Local PostgreSQL and the test runner
  seed/                     Sample data and seed script
  test/                     Automated tests
frontend/
  src/
    pages/                  Overview, auction list, auction details, new RFQ, suppliers
    components/             Charts, countdown, ranking board, bid form, activity log, toasts
    lib/                    API client, formatting, hooks
docs/                       HLD and schema
render.yaml                 Render Blueprint (database + web service)
```

## Known limits

- No login. The details page has a "Bidding as" picker so you can act as any invited supplier.
- The UI refreshes by polling (every 3 s on the details page), not WebSockets.
- No award step after an auction closes.
