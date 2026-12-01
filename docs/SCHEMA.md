# Database Schema

The schema lives in [backend/src/db/migrations/001_init.sql](../backend/src/db/migrations/001_init.sql).
It is written for PostgreSQL and applied automatically when the server or seed script starts, or by hand with `npm run migrate`.

Two conventions are used everywhere:
- **Times** are `BIGINT` milliseconds since the Unix epoch (UTC). The app owns the clock, which keeps time rules in one place and makes them easy to test with a fake clock. Date-only values (pickup date, quote validity) are `DATE`.
- **IDs** are `INTEGER GENERATED ALWAYS AS IDENTITY`. Flags are `BOOLEAN`.
- **Money** is `INTEGER` cents. `1250.50` is stored as `125050`. This avoids floating point rounding errors when adding charges.

## ER diagram

```mermaid
erDiagram
    suppliers ||--o{ rfq_suppliers : "is invited to"
    rfqs ||--o{ rfq_suppliers : "invites"
    rfq_suppliers ||--o{ bids : "places"
    rfqs ||--o{ auction_extensions : "has"
    bids ||--o| auction_extensions : "causes"
    rfqs ||--o{ activity_log : "has"
    bids |o--o{ activity_log : "logged in"
    suppliers |o--o{ activity_log : "logged in"
    auction_extensions |o--o| activity_log : "logged in"

    suppliers {
        INTEGER id PK
        TEXT name
        TEXT code UK
        TEXT contact_email
        BIGINT created_at
    }
    rfqs {
        INTEGER id PK
        TEXT reference_id UK
        TEXT name
        TEXT origin
        TEXT destination
        TEXT cargo_details
        TEXT currency
        DATE pickup_date
        BOOLEAN is_british_auction
        BIGINT bid_start_at
        BIGINT bid_close_at
        BIGINT current_close_at
        BIGINT forced_close_at
        INTEGER trigger_window_minutes
        INTEGER extension_minutes
        TEXT trigger_type
        INTEGER extension_count
        TEXT final_status
        BIGINT closed_at
        BIGINT created_at
    }
    rfq_suppliers {
        INTEGER rfq_id PK, FK
        INTEGER supplier_id PK, FK
        BIGINT invited_at
    }
    bids {
        INTEGER id PK
        INTEGER rfq_id FK
        INTEGER supplier_id FK
        TEXT carrier_name
        INTEGER freight_charges
        INTEGER origin_charges
        INTEGER destination_charges
        INTEGER total_amount
        INTEGER transit_days
        DATE quote_valid_until
        TEXT notes
        TEXT client_bid_id
        INTEGER rank_after_bid
        BIGINT submitted_at
    }
    auction_extensions {
        INTEGER id PK
        INTEGER rfq_id FK
        INTEGER bid_id FK, UK
        TEXT trigger_type
        BIGINT previous_close_at
        BIGINT new_close_at
        BOOLEAN capped_at_forced
        TEXT reason
        BIGINT created_at
    }
    activity_log {
        INTEGER id PK
        INTEGER rfq_id FK
        TEXT event_type
        INTEGER bid_id FK
        INTEGER supplier_id FK
        INTEGER extension_id FK
        TEXT message
        BIGINT created_at
    }
```

## Tables

### suppliers
Freight forwarders or carriers who can bid.

| Column | Notes |
|---|---|
| `code` | Short unique code, e.g. `KN`. `UNIQUE` |

### rfqs
One row per RFQ. A British auction is an RFQ with `is_british_auction = 1`.

| Column | Notes |
|---|---|
| `reference_id` | e.g. `RFQ-2026-1001`. `UNIQUE`. Created automatically if left empty |
| `bid_close_at` | Close time set at creation. Never changes, kept for history |
| `current_close_at` | Close time now. Starts equal to `bid_close_at` and moves forward with each extension |
| `forced_close_at` | Hard limit. Bidding always stops here |
| `trigger_window_minutes` | X |
| `extension_minutes` | Y |
| `trigger_type` | `BID_RECEIVED`, `ANY_RANK_CHANGE` or `L1_CHANGE` |
| `extension_count` | Number of extensions so far |
| `final_status` | `CLOSED` or `FORCE_CLOSED`, set once when the close is recorded. Live status is computed from the times |

Checks:
- `bid_close_at > bid_start_at`
- `bid_close_at <= current_close_at <= forced_close_at`, so an extension can never pass the forced close
- British auction: `forced_close_at > bid_close_at`, X and Y between 1 and 240, trigger set
- Standard RFQ: `forced_close_at = bid_close_at`, X, Y and trigger are `NULL`

Indexes: `current_close_at` (list sorting) and a partial index on `current_close_at WHERE final_status IS NULL` (close checker).

### rfq_suppliers
Which suppliers are invited to which RFQ. Primary key `(rfq_id, supplier_id)`.

### bids
Every bid ever placed. Rows are only inserted, never updated (apart from `rank_after_bid`, which is set in the same transaction).

| Column | Notes |
|---|---|
| `total_amount` | `CHECK (total_amount = freight_charges + origin_charges + destination_charges)` and `> 0` |
| `transit_days` | 1 to 120 |
| `client_bid_id` | UUID from the browser. `UNIQUE (rfq_id, client_bid_id)` stops double submits |
| `rank_after_bid` | The supplier's rank right after this bid, for the history view |

Foreign key `(rfq_id, supplier_id)` points to `rfq_suppliers`, so the database itself refuses a bid from a supplier who is not invited.

Indexes: `(rfq_id, supplier_id, submitted_at)` to find each supplier's latest bid, `(rfq_id, submitted_at)` for the history.

### auction_extensions
Audit record for each time extension.

| Column | Notes |
|---|---|
| `bid_id` | The bid that caused it. `UNIQUE`, so one bid can extend an auction at most once |
| `previous_close_at`, `new_close_at` | `CHECK (new_close_at > previous_close_at)` |
| `capped_at_forced` | 1 if the full Y minutes would have passed the forced close |
| `reason` | Plain text, e.g. "L1 changed from DB Schenker to Kuehne+Nagel in the last 10 min" |

### activity_log
Everything shown in the activity log and on the dashboard.

`event_type` is one of `RFQ_CREATED`, `BID_SUBMITTED`, `TIME_EXTENDED`, `EXTENSION_LIMIT_REACHED`, `AUCTION_CLOSED`, `AUCTION_FORCE_CLOSED`.

Indexes: `(rfq_id, created_at)` for the details page, `created_at` for the dashboard feed.

### schema_migrations
Names of the migration files already applied.

## Common queries

Current ranking of an RFQ (latest bid per supplier):

```sql
SELECT DISTINCT ON (b.supplier_id) b.*, s.name,
       COUNT(*) OVER (PARTITION BY b.supplier_id) AS bid_count
FROM bids b JOIN suppliers s ON s.id = b.supplier_id
WHERE b.rfq_id = $1
ORDER BY b.supplier_id, b.submitted_at DESC, b.id DESC
-- then sorted in code: total_amount, then submitted_at, then id
```

Lock an auction before changing it (used for every bid):

```sql
SELECT * FROM rfqs WHERE id = $1 FOR UPDATE;
```

Current lowest bid (each supplier's bids only go down, so the overall minimum is the L1 price):

```sql
SELECT MIN(total_amount) FROM bids WHERE rfq_id = $1;
```
