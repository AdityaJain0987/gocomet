# Comet RFQ: British Auction for freight RFQs

A small RFQ (Request for Quotation) system for freight shipments where suppliers compete in a **British auction**.
Suppliers keep lowering their price. If a bid lands near the end and meets the RFQ's trigger, the close time moves forward.
The auction always ends by the forced close time.

- **Backend:** Node.js, Express 5, SQLite (Node's built-in `node:sqlite`)
- **Frontend:** React 19, React Router, Vite, plain CSS
- **Docs:** [High-level design](docs/HLD.md) · [Database schema and ER diagram](docs/SCHEMA.md)

## Features

- Create an RFQ with British auction on or off: bid start, bid close, forced close, pickup date, X, Y and the trigger type
- Three extension triggers: any new bid, any rank change, or an L1 change in the last X minutes
- Supplier quotes with carrier, freight / origin / destination charges, transit time and quote validity
- Live ranking (L1, L2, L3, ...) with the gap to L1
- Full bid history. Old bids are never overwritten
- Activity log with every bid, every extension and the reason for it, and the close
- Auction list with status filter (Active, Upcoming, Closed, Force closed), type filter and search
- Dashboard with live auctions, recent activity, and results (bids per RFQ, price drop for extended and non-extended auctions)
- Countdown that follows the server clock, not the browser clock

## Requirements

- **Node.js 22.13 or newer** (tested on Node 24.14). `node:sqlite` is built in, so there is no database server to install.
- npm

## Setup and run

```bash
# 1. Install dependencies for backend and frontend
npm run setup

# 2. (optional) Create backend/.env from the example
cp backend/.env.example backend/.env

# 3. Load sample data (creates backend/data/rfq.db)
npm run seed

# 4. Build the frontend and start the server
npm run build
npm start
```

Open http://localhost:4000. The Express server serves both the API and the built frontend.

### Development mode (hot reload)

Run these in two terminals:

```bash
npm run dev:api    # API on http://localhost:4000, restarts on file changes
npm run dev:web    # Vite on http://localhost:5173, sends /api calls to port 4000
```

Then open http://localhost:5173.

## Environment variables

All are optional. They go in `backend/.env` (see `backend/.env.example`).

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `4000` | Port for the API and the built frontend |
| `DB_PATH` | `./data/rfq.db` | SQLite file, relative to `backend/` |
| `CLOSE_CHECK_INTERVAL_MS` | `2000` | How often the server looks for auctions that just ended, to write the close log entry |
| `FRONTEND_DIST` | `../frontend/dist` | Folder with the built frontend. If it does not exist, only the API is served |

For the Vite dev server you can set `API_URL` (default `http://localhost:4000`) to point the `/api` proxy somewhere else.

## Database migrations and sample data

Migrations are plain SQL files in `backend/src/db/migrations/`. They run automatically when the server or the seed script starts. To run them by hand:

```bash
npm run migrate --prefix backend
```

Sample data:

```bash
npm run seed          # loads sample data, only if the database is empty
npm run seed:reset    # deletes ALL data first, then loads the sample data
```

The sample data is in `backend/seed/sampleData.js`. Times are relative to when you run the seed, so the live auctions are always live right after seeding. The seed script replays each bid through the real bidding code with a fake clock, so the rank changes and extensions in the sample data come from the actual auction logic.

What you get:

| RFQ | Route | Shows |
|---|---|---|
| RFQ-2026-1001 | BOM → FRA, pharma | Live, closes in about 20 min, already extended once by an L1 change. Good for trying an extension yourself |
| RFQ-2026-1002 | MAA → DXB | Live for about 2 h, "any rank change" trigger |
| RFQ-2026-1003 | DEL → JFK | Live for about 4 h, "any new bid" trigger |
| RFQ-2026-1004 | BLR → SIN | Upcoming, starts tomorrow |
| RFQ-2026-1005 | FRA → BOM | Force closed: 3 extensions, the last one capped at the forced close, then one more bid that could not extend |
| RFQ-2026-1006 | COK → LHR | Closed after one L1-change extension, plus a later bid that did not change L1 |
| RFQ-2026-1007 | AMD → IST | Closed, rank changes happened before the window so no extension |
| RFQ-2026-1008, 1009 | DEL → SIN, BOM → AMS | Standard RFQs (no British auction), for comparison on the dashboard |
| RFQ-2026-1010 | HKG → BLR | Closed after two rank-change extensions |

Supplier names are real forwarders and airlines, used only as demo data. Contact emails use the reserved `.example` domain.

## Tests

```bash
npm test
```

This runs the backend tests with Node's built-in test runner (`node --test`). There are 25 tests in 4 files:

- `auctionRules.test.js`: ranking and tie-breaks, status at every boundary, trigger window edges, each trigger type, capping at the forced close
- `auctionService.test.js`: RFQ validation, bid rules (start time, lower than own last bid, invited only, bad values), a bid exactly at the close time, each trigger type end to end, consecutive extensions up to the forced close, close events written once, standard RFQs, duplicate `clientBidId`, database `CHECK` constraints
- `api.test.js`: the full flow over HTTP and the error responses
- `concurrency.test.js`: two worker threads with separate database connections bid on the same auction at the same time; checks there are exactly 3 extensions, an unbroken chain of close times, no close past the forced close, and correct stored ranks

The service tests use an in-memory database and a fake clock, so they are fast and do not depend on the time of day.

## How the extension works (short version)

For every accepted bid, inside one database transaction:

1. The bid is rejected if bidding has not started, or if `now >= current close`.
2. The bid is rejected if the supplier is not invited or the new total is not lower than their last one.
3. The ranking is worked out before and after the bid.
4. If `current close - X <= now < current close`, the trigger is checked:
   - **Any new bid:** always extends.
   - **Any rank change:** extends if a supplier who already had a rank now has a different one.
   - **L1 change:** extends if a different supplier is now L1.
5. New close = `min(current close + Y, forced close)`. The extension and its reason are saved and logged.

More detail, with a worked example, is in [docs/HLD.md](docs/HLD.md#auction-extension-rules).

## Project layout

```
backend/
  src/
    app.js                  Express routes and error handling
    server.js               Starts the server and the close checker
    config.js               Environment variables
    validation.js           Input checks for suppliers, RFQs and bids
    db/                     Connection, transactions, migrations
    services/
      auctionRules.js       Pure rules: ranking, status, triggers
      auctionService.js     Database work: RFQs, bids, extensions, dashboard
  seed/                     Sample data and seed script
  test/                     Automated tests
frontend/
  src/
    pages/                  Dashboard, AuctionList, AuctionDetails, CreateRfq, Suppliers
    components/             Bid form, ranking table, activity log, countdown
    lib/                    API client, formatting, hooks
docs/                       HLD and schema
```

## Known limits

- No login. The details page has a "Bidding as" picker so you can act as any invited supplier. A real system would take the supplier from the logged-in user.
- The UI refreshes by polling (every 3 s on the details page), not WebSockets.
- No award step after an auction closes.
