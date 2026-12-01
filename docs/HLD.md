# High-Level Design

## What the system does

Buyers create RFQs for freight shipments. Invited suppliers bid by lowering their price.
When a bid that meets the RFQ's trigger lands near the end, the close time moves forward.
The close time can never pass the forced close time.

## Architecture

```mermaid
flowchart LR
    subgraph Browser
        UI[React app<br/>Dashboard, Auctions, Details, New RFQ, Suppliers]
    end

    subgraph Server["Node.js server (Express)"]
        API[REST API<br/>/api/rfqs, /api/suppliers, /api/dashboard]
        SVC[Auction service<br/>bids, ranking, extensions]
        RULES[Auction rules<br/>pure functions]
        CLOSER[Close checker<br/>runs every 2 s]
    end

    DB[(PostgreSQL)]

    UI -- "fetch JSON, poll every 3-10 s" --> API
    API --> SVC
    SVC --> RULES
    SVC -- "transaction + SELECT ... FOR UPDATE" --> DB
    CLOSER --> SVC
```

| Part | Tech | Job |
|---|---|---|
| Frontend | React 19, React Router, Vite, plain CSS | Pages, forms, live countdown, polling |
| API | Express 5 | Routes, JSON in/out, error format |
| Auction service | `backend/src/services/auctionService.js` | All database work for RFQs and bids, one transaction per bid |
| Auction rules | `backend/src/services/auctionRules.js` | Ranking, status, trigger window, trigger checks, next close time. No database, easy to test |
| Close checker | `setInterval` in `server.js` | Writes the "auction closed" log entry once an auction ends |
| Database | PostgreSQL through `pg` (connection pool) | Storage, constraints, row locks |

In production mode the same Express server also serves the built frontend from `frontend/dist`, so the whole app runs as one process on one port.

## Main decisions

**The backend owns time and status.** The status (Upcoming, Active, Closed, Force closed) is always worked out from the stored times and the server clock. Every API response includes `serverTime`. The UI uses it to correct its countdown, so a wrong clock on the user's computer does not matter. The UI countdown is only for display. The server decides whether a bid is accepted.

**One transaction per bid, with a row lock.** Placing a bid starts a transaction and runs `SELECT * FROM rfqs WHERE id = $1 FOR UPDATE`. This locks only that auction's row before anything else is read. A second bid on the same auction waits until the first commits; bids on other auctions are not blocked. The server reads the time *after* it has the lock. Then it checks the auction state, saves the bid, compares rankings and extends the close time. So:
- two bids can never both read the same "before" ranking,
- bid order and bid timestamps always agree,
- the close time is only changed by one bid at a time.

The lock lives in the database, so it also works with several server instances. There is a test for this (`concurrency.test.js`): two separate connection pools fire 40 bids at the same auction at the same time. The close checker uses `FOR UPDATE SKIP LOCKED`, so it never waits on an auction that is busy with a bid. Migrations use a PostgreSQL advisory lock so two instances starting together do not both migrate.

**Database constraints are the last line of defence.** Even if the code had a bug, the schema rejects a forced close earlier than the close time, a current close past the forced close, a bid total that does not match its charges, and a second extension from the same bid.

**Bids are never changed.** Each new bid is a new row. A supplier's current quote is their latest row. The full history is always available.

**Duplicate submits.** The bid form sends a `clientBidId` (a UUID). If the same ID arrives twice (double click, network retry), the server returns the bid it already saved and does not extend again. A unique index enforces this.

**Polling instead of WebSockets.** The details page polls every 3 seconds, the list every 10 seconds and the dashboard every 5 seconds. Polling pauses while the tab is hidden. This is simple and good enough for a few users. WebSockets or Server-Sent Events would be the next step for many users.

**PostgreSQL.** Real row-level locking, `CHECK` and foreign key constraints, `DISTINCT ON` for "latest bid per supplier", and it runs on every host. The first version used SQLite (still on the `main` branch); moving over meant async queries, `$1` parameters, identity columns and the row lock above. For local work, `npm run db:local` starts an embedded PostgreSQL, and the tests start their own.

## Auction extension rules

Words used below:
- **X** = trigger window in minutes, **Y** = extension in minutes
- **current close** = the close time right now (moves with extensions)
- **forced close** = hard limit

For every accepted bid, inside the transaction:

1. Reject the bid if `now < bid start` (not started) or `now >= current close` (closed). A bid exactly at the close time is too late.
2. Reject it if the supplier is not invited, or if the new total is not lower than the supplier's own last total.
3. Work out the ranking **before** the bid, save the bid, and work out the ranking **after** it.
   Ranking uses each supplier's latest bid. Lower total ranks higher. On a tie, the supplier who reached that price first ranks higher.
4. Check if the bid is in the trigger window: `current close - X <= now < current close`.
5. If it is, check the RFQ's trigger:
   - **Any new bid:** always true.
   - **Any rank change:** true if any supplier who already had a rank now has a different rank. A new supplier joining at the bottom does not count, because nobody moved. A supplier lowering their price but keeping the same rank does not count.
   - **L1 change:** true if the L1 supplier after the bid is different from the L1 before it. The very first bid of an auction does not count, because there was no L1 to replace.
6. If the trigger is met:
   - New close = `min(current close + Y, forced close)`.
   - If the current close is already at the forced close, nothing changes and the log says "Not extended (forced close limit)".
   - Otherwise the RFQ row is updated, an `auction_extensions` row is saved with the old time, the new time and the reason, and an activity log entry is added.

Example (X = 10, Y = 5, close 18:00, forced close 18:12):

| Bid time | In window? | Close before | Close after |
|---|---|---|---|
| 17:45 | no (window starts 17:50) | 18:00 | 18:00 |
| 17:55 | yes | 18:00 | 18:05 |
| 18:03 | yes (window is now 17:55–18:05) | 18:05 | 18:10 |
| 18:08 | yes | 18:10 | 18:12 (capped) |
| 18:11 | yes | 18:12 | 18:12 (limit reached, logged) |
| 18:12 | — | rejected, bidding closed | |

## Status

| Status | When |
|---|---|
| Upcoming | `now < bid start` |
| Active | `bid start <= now < current close` |
| Force closed | ended, and the current close reached the forced close time |
| Closed | ended before reaching the forced close time (or a standard RFQ) |

The close checker writes one "Auction closed" or "Auction force closed" log entry per auction. It is timestamped with the real close time, not the time the checker ran. A conditional `UPDATE ... WHERE final_status IS NULL` makes sure it is written only once.

## API

| Method | Path | What it does |
|---|---|---|
| GET | `/api/health` | Health check |
| GET | `/api/dashboard` | Counts, live auctions, recent activity, results |
| GET | `/api/suppliers` | List suppliers |
| POST | `/api/suppliers` | Add a supplier |
| GET | `/api/rfqs?status=&type=&search=` | List RFQs. `status`: UPCOMING, ACTIVE, CLOSED, FORCE_CLOSED. `type`: british (default), standard, all |
| POST | `/api/rfqs` | Create an RFQ |
| GET | `/api/rfqs/:id` | RFQ details, ranking, all bids, extensions, activity log |
| POST | `/api/rfqs/:id/bids` | Place a bid |

Errors always look like this:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Bid close time must be in the future",
             "fields": { "bidCloseAt": "Bid close time must be in the future" } },
  "serverTime": 1796134172812 }
```

| HTTP | Code | Meaning |
|---|---|---|
| 400 | `VALIDATION_ERROR`, `BAD_JSON`, `BAD_ID`, `BAD_FILTER` | Bad input |
| 403 | `NOT_INVITED` | Supplier is not invited to this RFQ |
| 404 | `NOT_FOUND` | RFQ, supplier or route not found |
| 409 | `NOT_STARTED`, `AUCTION_CLOSED` | Bidding is not open |
| 409 | `DUPLICATE_REFERENCE`, `DUPLICATE_CODE`, `DUPLICATE_BID` | Unique value already used |
| 422 | `BID_NOT_LOWER` | New total is not lower than the supplier's last bid |

## Not in scope

- Login and roles. Anyone using the app can act as the buyer or as any invited supplier ("Bidding as" picker). In a real system the supplier would come from the logged-in user, and suppliers might not see each other's names.
- Awarding the RFQ to a supplier after it closes.
- Email or push notifications.
