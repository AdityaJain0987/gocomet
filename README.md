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

## How extensions work

Each bid runs in one transaction that locks the auction row (`SELECT ... FOR UPDATE`). If the bid is valid, lands in the last X minutes and meets the trigger, the close moves to `min(close + Y, forced close)` and the extension is logged with its reason.

## Branches

`postgres`: current version (PostgreSQL, redesigned UI) · `main`: first version (SQLite)
