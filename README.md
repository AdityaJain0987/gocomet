# GoComet RFQ Auctions

RFQ system for freight where suppliers compete in a **British auction**: bids near the end extend the auction, and it always stops at the forced close time.

**Live demo:** https://gocomet-rfq.onrender.com · **Docs:** [HLD](docs/HLD.md) · [Schema](docs/SCHEMA.md)

## Features

- Create RFQs with bid start, close, forced close, pickup date, trigger window (X) and extension (Y)
- Three extension triggers: any new bid, any rank change, or L1 change in the last X minutes
- Supplier quotes: carrier, freight / origin / destination charges, transit time, validity
- Live ranking (L1, L2, ...), price history chart, bid history and activity log with extension reasons
- Auction list with status filters (Active, Upcoming, Closed, Force closed), dashboard with metrics

## Tech stack

React 19 + Vite · Node.js + Express 5 · PostgreSQL · Render

## Run locally

Needs Node.js 22.12+. PostgreSQL is optional: `db:local` starts one for you.

```bash
npm run setup                          # install backend and frontend
cp backend/.env.example backend/.env
npm run db:local --prefix backend      # separate terminal: local PostgreSQL
npm run seed                           # migrations + sample data
npm run build && npm start             # http://localhost:4000
```

Dev mode with hot reload: `npm run dev:api` and `npm run dev:web` (http://localhost:5173).

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | required | PostgreSQL connection string |
| `DATABASE_SSL` | auto | `true` / `false`; auto uses SSL for hosted databases |
| `PORT` | `4000` | Server port |
| `CLOSE_CHECK_INTERVAL_MS` | `2000` | How often ended auctions are recorded |

## Useful commands

```bash
npm test                               # 27 backend tests on a throwaway PostgreSQL
npm run seed:reset                     # wipe data and reload sample data
npm run migrate --prefix backend       # run migrations only
```

## Deploy (Render)

`render.yaml` creates the PostgreSQL database and web service. In Render: **New + → Blueprint** → this repo → branch `postgres` → **Apply**.
The demo reloads fresh sample data on every start, so live auctions are always running.

## How extensions work

Each bid runs in one transaction that locks the auction row (`SELECT ... FOR UPDATE`). If the bid is valid, lands in the last X minutes and meets the trigger, the close moves to `min(close + Y, forced close)` and the extension is logged with its reason.

## Branches

`postgres`: current version (PostgreSQL, redesigned UI) · `main`: first version (SQLite)
