-- Initial schema for the British Auction RFQ system.
-- All timestamps are stored as INTEGER milliseconds since the Unix epoch (UTC).
-- All money values are stored as INTEGER cents to avoid floating point errors.

CREATE TABLE suppliers (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT    NOT NULL,
  code          TEXT    NOT NULL UNIQUE,
  contact_email TEXT,
  created_at    INTEGER NOT NULL
);

CREATE TABLE rfqs (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  reference_id           TEXT    NOT NULL UNIQUE,
  name                   TEXT    NOT NULL,
  origin                 TEXT    NOT NULL,
  destination            TEXT    NOT NULL,
  cargo_details          TEXT,
  currency               TEXT    NOT NULL DEFAULT 'USD',
  pickup_date            TEXT    NOT NULL,              -- YYYY-MM-DD
  is_british_auction     INTEGER NOT NULL DEFAULT 1 CHECK (is_british_auction IN (0, 1)),
  bid_start_at           INTEGER NOT NULL,
  bid_close_at           INTEGER NOT NULL,              -- close time set at creation, never changes
  current_close_at       INTEGER NOT NULL,              -- moves forward when the auction is extended
  forced_close_at        INTEGER NOT NULL,              -- hard limit, bidding always stops here
  trigger_window_minutes INTEGER,                       -- X
  extension_minutes      INTEGER,                       -- Y
  trigger_type           TEXT CHECK (trigger_type IN ('BID_RECEIVED', 'ANY_RANK_CHANGE', 'L1_CHANGE')),
  extension_count        INTEGER NOT NULL DEFAULT 0,
  final_status           TEXT CHECK (final_status IN ('CLOSED', 'FORCE_CLOSED')),  -- set once the close is recorded
  closed_at              INTEGER,
  created_at             INTEGER NOT NULL,

  CHECK (bid_close_at > bid_start_at),
  CHECK (current_close_at >= bid_close_at AND current_close_at <= forced_close_at),
  -- British auctions need X, Y, a trigger and a forced close later than the close time.
  -- Standard RFQs never extend, so their forced close is the same as the close time.
  CHECK (
    (is_british_auction = 1
      AND forced_close_at > bid_close_at
      AND trigger_window_minutes BETWEEN 1 AND 240
      AND extension_minutes BETWEEN 1 AND 240
      AND trigger_type IS NOT NULL)
    OR
    (is_british_auction = 0
      AND forced_close_at = bid_close_at
      AND trigger_window_minutes IS NULL
      AND extension_minutes IS NULL
      AND trigger_type IS NULL)
  )
);

CREATE INDEX idx_rfqs_current_close ON rfqs (current_close_at);
CREATE INDEX idx_rfqs_open ON rfqs (final_status, current_close_at);

-- Suppliers invited to bid on an RFQ. Only invited suppliers can bid.
CREATE TABLE rfq_suppliers (
  rfq_id      INTEGER NOT NULL REFERENCES rfqs (id) ON DELETE CASCADE,
  supplier_id INTEGER NOT NULL REFERENCES suppliers (id),
  invited_at  INTEGER NOT NULL,
  PRIMARY KEY (rfq_id, supplier_id)
);

CREATE INDEX idx_rfq_suppliers_supplier ON rfq_suppliers (supplier_id);

-- Every bid ever placed. Bids are never updated or overwritten.
-- A supplier's current quote is their latest row here.
CREATE TABLE bids (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  rfq_id              INTEGER NOT NULL,
  supplier_id         INTEGER NOT NULL,
  carrier_name        TEXT    NOT NULL,
  freight_charges     INTEGER NOT NULL CHECK (freight_charges >= 0),
  origin_charges      INTEGER NOT NULL CHECK (origin_charges >= 0),
  destination_charges INTEGER NOT NULL CHECK (destination_charges >= 0),
  total_amount        INTEGER NOT NULL CHECK (total_amount > 0),
  transit_days        INTEGER NOT NULL CHECK (transit_days BETWEEN 1 AND 120),
  quote_valid_until   TEXT    NOT NULL,                 -- YYYY-MM-DD
  notes               TEXT,
  client_bid_id       TEXT,                             -- sent by the client to catch double submits
  rank_after_bid      INTEGER,                          -- supplier's rank right after this bid
  submitted_at        INTEGER NOT NULL,

  CHECK (total_amount = freight_charges + origin_charges + destination_charges),
  FOREIGN KEY (rfq_id, supplier_id) REFERENCES rfq_suppliers (rfq_id, supplier_id),
  UNIQUE (rfq_id, client_bid_id)
);

CREATE INDEX idx_bids_rfq_supplier_time ON bids (rfq_id, supplier_id, submitted_at);
CREATE INDEX idx_bids_rfq_time ON bids (rfq_id, submitted_at);

-- One row per extension. A single bid can cause at most one extension.
CREATE TABLE auction_extensions (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  rfq_id            INTEGER NOT NULL REFERENCES rfqs (id) ON DELETE CASCADE,
  bid_id            INTEGER NOT NULL UNIQUE REFERENCES bids (id),
  trigger_type      TEXT    NOT NULL CHECK (trigger_type IN ('BID_RECEIVED', 'ANY_RANK_CHANGE', 'L1_CHANGE')),
  previous_close_at INTEGER NOT NULL,
  new_close_at      INTEGER NOT NULL,
  capped_at_forced  INTEGER NOT NULL DEFAULT 0 CHECK (capped_at_forced IN (0, 1)),
  reason            TEXT    NOT NULL,
  created_at        INTEGER NOT NULL,

  CHECK (new_close_at > previous_close_at)
);

CREATE INDEX idx_extensions_rfq ON auction_extensions (rfq_id, created_at);

-- Activity log shown on the auction details page and dashboard.
CREATE TABLE activity_log (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  rfq_id       INTEGER NOT NULL REFERENCES rfqs (id) ON DELETE CASCADE,
  event_type   TEXT    NOT NULL CHECK (event_type IN (
                 'RFQ_CREATED', 'BID_SUBMITTED', 'TIME_EXTENDED',
                 'EXTENSION_LIMIT_REACHED', 'AUCTION_CLOSED', 'AUCTION_FORCE_CLOSED')),
  bid_id       INTEGER REFERENCES bids (id),
  supplier_id  INTEGER REFERENCES suppliers (id),
  extension_id INTEGER REFERENCES auction_extensions (id),
  message      TEXT    NOT NULL,
  created_at   INTEGER NOT NULL
);

CREATE INDEX idx_activity_rfq_time ON activity_log (rfq_id, created_at);
CREATE INDEX idx_activity_time ON activity_log (created_at);
