import { withTransaction } from '../db/connection.js';
import { AppError, conflict, forbidden, notFound } from '../errors.js';
import { validateBid, validateRfq, validateSupplier } from '../validation.js';
import {
  TRIGGER_LABELS,
  evaluateTrigger,
  getStatus,
  isInTriggerWindow,
  nextCloseTime,
  rankBids,
} from './auctionRules.js';

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

export function formatMoney(cents, currency) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100);
}

// SQL version of getStatus(), used for filtering the list. Keep both in sync.
// $1 is always the current time.
const STATUS_SQL = `CASE
  WHEN $1 < r.bid_start_at THEN 'UPCOMING'
  WHEN $1 < r.current_close_at THEN 'ACTIVE'
  WHEN r.is_british_auction AND r.current_close_at >= r.forced_close_at THEN 'FORCE_CLOSED'
  ELSE 'CLOSED' END`;

const BID_COLUMNS = `b.*, s.name AS supplier_name, s.code AS supplier_code`;

function mapRfq(row) {
  return {
    id: row.id,
    referenceId: row.reference_id,
    name: row.name,
    origin: row.origin,
    destination: row.destination,
    cargoDetails: row.cargo_details,
    currency: row.currency,
    pickupDate: row.pickup_date,
    isBritishAuction: row.is_british_auction,
    bidStartAt: row.bid_start_at,
    bidCloseAt: row.bid_close_at,
    currentCloseAt: row.current_close_at,
    forcedCloseAt: row.forced_close_at,
    triggerWindowMinutes: row.trigger_window_minutes,
    extensionMinutes: row.extension_minutes,
    triggerType: row.trigger_type,
    triggerLabel: row.trigger_type ? TRIGGER_LABELS[row.trigger_type] : null,
    extensionCount: row.extension_count,
    createdAt: row.created_at,
  };
}

function mapBid(row) {
  return {
    bidId: row.id,
    supplierId: row.supplier_id,
    supplierName: row.supplier_name,
    supplierCode: row.supplier_code,
    carrierName: row.carrier_name,
    freightCharges: row.freight_charges,
    originCharges: row.origin_charges,
    destinationCharges: row.destination_charges,
    totalAmount: row.total_amount,
    transitDays: row.transit_days,
    quoteValidUntil: row.quote_valid_until,
    notes: row.notes,
    rankAfterBid: row.rank_after_bid,
    submittedAt: row.submitted_at,
  };
}

function mapActivity(row) {
  return {
    id: row.id,
    rfqId: row.rfq_id,
    eventType: row.event_type,
    bidId: row.bid_id,
    supplierId: row.supplier_id,
    message: row.message,
    createdAt: row.created_at,
    referenceId: row.reference_id,
    extension: row.extension_id && row.new_close_at != null
      ? {
          previousCloseAt: row.previous_close_at,
          newCloseAt: row.new_close_at,
          cappedAtForced: row.capped_at_forced,
          reason: row.reason,
        }
      : null,
  };
}

// db can be the pool or a client inside a transaction.
async function many(db, sql, params = []) {
  return (await db.query(sql, params)).rows;
}
async function one(db, sql, params = []) {
  return (await db.query(sql, params)).rows[0] ?? null;
}

async function log(db, entry) {
  await db.query(
    `INSERT INTO activity_log (rfq_id, event_type, bid_id, supplier_id, extension_id, message, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [entry.rfqId, entry.eventType, entry.bidId ?? null, entry.supplierId ?? null, entry.extensionId ?? null, entry.message, entry.createdAt]
  );
}

async function currentRanking(db, rfqId) {
  // Latest bid of each supplier, plus how many bids they placed.
  const rows = await many(db, `
    SELECT DISTINCT ON (b.supplier_id) ${BID_COLUMNS},
           COUNT(*) OVER (PARTITION BY b.supplier_id) AS bid_count
    FROM bids b JOIN suppliers s ON s.id = b.supplier_id
    WHERE b.rfq_id = $1
    ORDER BY b.supplier_id, b.submitted_at DESC, b.id DESC`, [rfqId]);
  return rankBids(rows.map((row) => ({ ...mapBid(row), bidCount: row.bid_count })));
}

export function createAuctionService(pool, { clock = () => Date.now() } = {}) {
  async function loadRfq(db, id, { lock = false } = {}) {
    const row = await one(db, `SELECT * FROM rfqs WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id]);
    if (!row) throw notFound(`RFQ ${id} was not found`);
    return mapRfq(row);
  }

  // ---------- Suppliers ----------

  async function listSuppliers() {
    const rows = await many(pool, `
      SELECT s.*,
        (SELECT COUNT(*) FROM rfq_suppliers rs WHERE rs.supplier_id = s.id) AS rfq_count,
        (SELECT COUNT(*) FROM bids b WHERE b.supplier_id = s.id) AS bid_count
      FROM suppliers s ORDER BY s.name`);
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      code: row.code,
      contactEmail: row.contact_email,
      rfqCount: row.rfq_count,
      bidCount: row.bid_count,
      createdAt: row.created_at,
    }));
  }

  async function createSupplier(input) {
    const data = validateSupplier(input);
    const row = await one(pool, `
      INSERT INTO suppliers (name, code, contact_email, created_at) VALUES ($1, $2, $3, $4)
      ON CONFLICT (code) DO NOTHING RETURNING id`, [data.name, data.code, data.contactEmail, clock()]);
    if (!row) throw conflict('DUPLICATE_CODE', `Supplier code ${data.code} is already used`);
    return (await listSuppliers()).find((s) => s.id === row.id);
  }

  // ---------- RFQs ----------

  async function nextReferenceId(db) {
    const year = new Date(clock()).getUTCFullYear();
    let n = (await one(db, 'SELECT COUNT(*) AS n FROM rfqs')).n + 1;
    const make = () => `RFQ-${year}-${String(n).padStart(4, '0')}`;
    while (await one(db, 'SELECT 1 FROM rfqs WHERE reference_id = $1', [make()])) n++;
    return make();
  }

  async function createRfq(input) {
    const now = clock();
    const data = validateRfq(input, now);

    return withTransaction(pool, async (db) => {
      const referenceId = data.referenceId ?? (await nextReferenceId(db));
      const found = await many(db, 'SELECT id FROM suppliers WHERE id = ANY($1::int[])', [data.supplierIds]);
      if (found.length !== data.supplierIds.length) {
        throw new AppError(400, 'VALIDATION_ERROR', 'One or more suppliers do not exist',
          { supplierIds: 'One or more suppliers do not exist' });
      }

      const row = await one(db, `
        INSERT INTO rfqs (reference_id, name, origin, destination, cargo_details, currency, pickup_date,
          is_british_auction, bid_start_at, bid_close_at, current_close_at, forced_close_at,
          trigger_window_minutes, extension_minutes, trigger_type, created_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10, $11, $12, $13, $14, $15)
        ON CONFLICT (reference_id) DO NOTHING
        RETURNING id`, [
        referenceId, data.name, data.origin, data.destination, data.cargoDetails, data.currency, data.pickupDate,
        data.isBritishAuction, data.bidStartAt, data.bidCloseAt, data.forcedCloseAt,
        data.triggerWindowMinutes, data.extensionMinutes, data.triggerType, now,
      ]);
      if (!row) {
        throw new AppError(409, 'DUPLICATE_REFERENCE', `Reference ID ${referenceId} is already used`,
          { referenceId: 'This reference ID is already used' });
      }

      await db.query(
        `INSERT INTO rfq_suppliers (rfq_id, supplier_id, invited_at) SELECT $1, unnest($2::int[]), $3`,
        [row.id, data.supplierIds, now]
      );

      const config = data.isBritishAuction
        ? `British auction: X = ${data.triggerWindowMinutes} min, Y = ${data.extensionMinutes} min, trigger: ${TRIGGER_LABELS[data.triggerType]}`
        : 'Standard RFQ (no extensions)';
      await log(db, {
        rfqId: row.id,
        eventType: 'RFQ_CREATED',
        message: `RFQ created with ${data.supplierIds.length} invited suppliers. ${config}`,
        createdAt: now,
      });
      return loadRfq(db, row.id);
    });
  }

  async function listRfqs({ status, search, type = 'british' } = {}) {
    await closeFinishedAuctions();
    const now = clock();
    const params = [now];
    const where = [];
    if (type === 'british') where.push('r.is_british_auction');
    if (type === 'standard') where.push('NOT r.is_british_auction');
    if (status) {
      params.push(status);
      where.push(`(${STATUS_SQL}) = $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      const p = `$${params.length}`;
      where.push(`(r.reference_id ILIKE ${p} OR r.name ILIKE ${p} OR r.origin ILIKE ${p} OR r.destination ILIKE ${p})`);
    }
    const rows = await many(pool, `
      SELECT r.*,
        (SELECT MIN(b.total_amount) FROM bids b WHERE b.rfq_id = r.id) AS lowest_bid,
        (SELECT s.name FROM bids b JOIN suppliers s ON s.id = b.supplier_id WHERE b.rfq_id = r.id
           ORDER BY b.total_amount, b.submitted_at, b.id LIMIT 1) AS l1_supplier,
        (SELECT COUNT(*) FROM bids b WHERE b.rfq_id = r.id) AS bid_count,
        (SELECT COUNT(*) FROM rfq_suppliers rs WHERE rs.rfq_id = r.id) AS supplier_count
      FROM rfqs r
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY
        CASE (${STATUS_SQL}) WHEN 'ACTIVE' THEN 0 WHEN 'UPCOMING' THEN 1 ELSE 2 END,
        CASE WHEN $1 < r.current_close_at THEN r.current_close_at END ASC,
        r.current_close_at DESC`, params);

    return rows.map((row) => {
      const rfq = mapRfq(row);
      return {
        ...rfq,
        status: getStatus(rfq, now),
        lowestBid: row.lowest_bid,
        l1Supplier: row.l1_supplier,
        bidCount: row.bid_count,
        supplierCount: row.supplier_count,
      };
    });
  }

  async function getRfqDetails(id) {
    await closeFinishedAuctions();
    const now = clock();
    const rfq = await loadRfq(pool, id);
    const [ranking, invitedSuppliers, bidRows, extRows, activityRows] = await Promise.all([
      currentRanking(pool, id),
      many(pool, `
        SELECT s.id, s.name, s.code FROM rfq_suppliers rs JOIN suppliers s ON s.id = rs.supplier_id
        WHERE rs.rfq_id = $1 ORDER BY s.name`, [id]),
      many(pool, `
        SELECT ${BID_COLUMNS} FROM bids b JOIN suppliers s ON s.id = b.supplier_id
        WHERE b.rfq_id = $1 ORDER BY b.submitted_at DESC, b.id DESC`, [id]),
      many(pool, 'SELECT * FROM auction_extensions WHERE rfq_id = $1 ORDER BY created_at, id', [id]),
      many(pool, `
        SELECT a.*, e.previous_close_at, e.new_close_at, e.capped_at_forced, e.reason
        FROM activity_log a LEFT JOIN auction_extensions e ON e.id = a.extension_id
        WHERE a.rfq_id = $1 ORDER BY a.created_at DESC, a.id DESC`, [id]),
    ]);

    return {
      rfq: { ...rfq, status: getStatus(rfq, now), inTriggerWindow: rfq.isBritishAuction && isInTriggerWindow(rfq, now) },
      ranking,
      invitedSuppliers,
      bids: bidRows.map(mapBid),
      extensions: extRows.map((row) => ({
        id: row.id,
        bidId: row.bid_id,
        triggerType: row.trigger_type,
        previousCloseAt: row.previous_close_at,
        newCloseAt: row.new_close_at,
        cappedAtForced: row.capped_at_forced,
        reason: row.reason,
        createdAt: row.created_at,
      })),
      activity: activityRows.map(mapActivity),
    };
  }

  // ---------- Bidding ----------

  // Places a bid and applies the extension rules, all in one transaction.
  // SELECT ... FOR UPDATE locks this RFQ's row, so bids on the same auction run one at a time
  // (bids on other auctions are not blocked). The time is read after the lock is taken,
  // so bid order and bid timestamps always agree.
  async function submitBid(rfqId, input) {
    const data = validateBid(input, clock());

    return withTransaction(pool, async (db) => {
      const rfq = await loadRfq(db, rfqId, { lock: true });
      const now = clock();

      // Same client bid ID sent twice (double click, retry): return the bid we already saved.
      if (data.clientBidId) {
        const existing = await one(db, `
          SELECT ${BID_COLUMNS} FROM bids b JOIN suppliers s ON s.id = b.supplier_id
          WHERE b.rfq_id = $1 AND b.client_bid_id = $2`, [rfqId, data.clientBidId]);
        if (existing) {
          if (existing.supplier_id !== data.supplierId) {
            throw conflict('DUPLICATE_BID', 'This bid ID was already used');
          }
          return {
            duplicate: true,
            bid: mapBid(existing),
            extension: null,
            ranking: await currentRanking(db, rfqId),
            rfq: { ...rfq, status: getStatus(rfq, now) },
          };
        }
      }

      const status = getStatus(rfq, now);
      if (status === 'UPCOMING') throw conflict('NOT_STARTED', 'Bidding has not started yet');
      if (status !== 'ACTIVE') throw conflict('AUCTION_CLOSED', 'Bidding is closed for this RFQ');

      const supplier = await one(db, 'SELECT * FROM suppliers WHERE id = $1', [data.supplierId]);
      if (!supplier) throw notFound('Supplier was not found');
      const invited = await one(db, 'SELECT 1 FROM rfq_suppliers WHERE rfq_id = $1 AND supplier_id = $2', [rfqId, data.supplierId]);
      if (!invited) throw forbidden(`${supplier.name} is not invited to this RFQ`);

      const lastBid = await one(db, `
        SELECT total_amount FROM bids WHERE rfq_id = $1 AND supplier_id = $2
        ORDER BY submitted_at DESC, id DESC LIMIT 1`, [rfqId, data.supplierId]);
      if (lastBid && data.totalAmount >= lastBid.total_amount) {
        throw new AppError(422, 'BID_NOT_LOWER',
          `Your new total must be lower than your last bid of ${formatMoney(lastBid.total_amount, rfq.currency)}`,
          { freightCharges: 'New total must be lower than your last bid' });
      }

      const before = await currentRanking(db, rfqId);
      const inserted = await one(db, `
        INSERT INTO bids (rfq_id, supplier_id, carrier_name, freight_charges, origin_charges,
          destination_charges, total_amount, transit_days, quote_valid_until, notes, client_bid_id, submitted_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`, [
        rfqId, data.supplierId, data.carrierName, data.freightCharges, data.originCharges,
        data.destinationCharges, data.totalAmount, data.transitDays, data.quoteValidUntil,
        data.notes, data.clientBidId, now,
      ]);
      const bidId = inserted.id;
      const after = await currentRanking(db, rfqId);
      const myRank = after.find((r) => r.supplierId === data.supplierId).rank;
      await db.query('UPDATE bids SET rank_after_bid = $1 WHERE id = $2', [myRank, bidId]);

      await log(db, {
        rfqId,
        eventType: 'BID_SUBMITTED',
        bidId,
        supplierId: data.supplierId,
        message: `${supplier.name} bid ${formatMoney(data.totalAmount, rfq.currency)} via ${data.carrierName} and is now L${myRank}`,
        createdAt: now,
      });

      let extension = null;
      let limitReached = false;

      if (rfq.isBritishAuction && isInTriggerWindow(rfq, now)) {
        const trigger = evaluateTrigger(rfq.triggerType, {
          before,
          after,
          bidderId: data.supplierId,
          bidderName: supplier.name,
          windowMinutes: rfq.triggerWindowMinutes,
        });

        if (trigger.triggered && rfq.currentCloseAt >= rfq.forcedCloseAt) {
          limitReached = true;
          await log(db, {
            rfqId,
            eventType: 'EXTENSION_LIMIT_REACHED',
            bidId,
            supplierId: data.supplierId,
            message: `${trigger.reason}, but the auction is already at its forced close time. Not extended.`,
            createdAt: now,
          });
        } else if (trigger.triggered) {
          const { newCloseAt, capped } = nextCloseTime(rfq);
          const reason = capped ? `${trigger.reason} (capped at forced close time)` : trigger.reason;
          const updated = await db.query(`
            UPDATE rfqs SET current_close_at = $1, extension_count = extension_count + 1
            WHERE id = $2 AND current_close_at = $3 AND $1 <= forced_close_at`,
            [newCloseAt, rfqId, rfq.currentCloseAt]);
          if (updated.rowCount !== 1) {
            // Cannot happen while we hold the row lock; fail instead of saving a wrong state.
            throw new AppError(500, 'EXTENSION_FAILED', 'Could not extend the auction, please retry');
          }
          const ext = await one(db, `
            INSERT INTO auction_extensions (rfq_id, bid_id, trigger_type, previous_close_at, new_close_at,
              capped_at_forced, reason, created_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
            [rfqId, bidId, rfq.triggerType, rfq.currentCloseAt, newCloseAt, capped, reason, now]);
          const addedMinutes = Math.round(((newCloseAt - rfq.currentCloseAt) / MINUTE) * 10) / 10;
          await log(db, {
            rfqId,
            eventType: 'TIME_EXTENDED',
            bidId,
            supplierId: data.supplierId,
            extensionId: ext.id,
            message: `Auction extended by ${addedMinutes} min. ${reason}`,
            createdAt: now,
          });
          extension = { id: ext.id, previousCloseAt: rfq.currentCloseAt, newCloseAt, cappedAtForced: capped, reason };
        }
      }

      const savedBid = await one(db, `
        SELECT ${BID_COLUMNS} FROM bids b JOIN suppliers s ON s.id = b.supplier_id WHERE b.id = $1`, [bidId]);
      const updatedRfq = await loadRfq(db, rfqId);
      return {
        duplicate: false,
        bid: mapBid(savedBid),
        rank: myRank,
        extension,
        limitReached,
        ranking: await currentRanking(db, rfqId),
        rfq: { ...updatedRfq, status: getStatus(updatedRfq, now) },
      };
    });
  }

  // ---------- Closing ----------

  // Records the close of every auction whose close time has passed.
  // The status itself is always worked out from the times; this only writes the log entry once.
  // SKIP LOCKED means an auction busy with a bid is simply picked up on the next run.
  async function closeFinishedAuctions() {
    const now = clock();
    const due = await one(pool, 'SELECT 1 FROM rfqs WHERE final_status IS NULL AND current_close_at <= $1 LIMIT 1', [now]);
    if (!due) return 0;

    return withTransaction(pool, async (db) => {
      const rows = await many(db, `
        SELECT * FROM rfqs WHERE final_status IS NULL AND current_close_at <= $1
        ORDER BY id FOR UPDATE SKIP LOCKED`, [now]);
      for (const row of rows) {
        const rfq = mapRfq(row);
        const status = getStatus(rfq, now);
        await db.query('UPDATE rfqs SET final_status = $1, closed_at = current_close_at WHERE id = $2', [status, rfq.id]);
        const l1 = (await currentRanking(db, rfq.id))[0];
        const result = l1 ? `L1: ${l1.supplierName} at ${formatMoney(l1.totalAmount, rfq.currency)}` : 'No bids were received';
        await log(db, {
          rfqId: rfq.id,
          eventType: status === 'FORCE_CLOSED' ? 'AUCTION_FORCE_CLOSED' : 'AUCTION_CLOSED',
          message: status === 'FORCE_CLOSED'
            ? `Auction force closed at the forced close time. ${result}`
            : `Auction closed. ${result}`,
          createdAt: rfq.currentCloseAt,
        });
      }
      return rows.length;
    });
  }

  // ---------- Dashboard ----------

  // tzOffsetMinutes (from the browser) lines hour buckets up with local clock hours.
  async function getDashboard({ tzOffsetMinutes = 0 } = {}) {
    const all = await listRfqs({ type: 'all' });
    const now = clock();
    const british = all.filter((r) => r.isBritishAuction);
    const live = british.filter((r) => r.status === 'ACTIVE');

    const HOUR = 60 * MINUTE;
    const offset = tzOffsetMinutes * MINUTE;
    const hourStart = Math.floor((now - offset) / HOUR) * HOUR + offset;
    const [bids24h, ext24h, activityRows, openingRows, hourRows, participation] = await Promise.all([
      one(pool, 'SELECT COUNT(*) AS n FROM bids WHERE submitted_at > $1', [now - DAY]),
      one(pool, 'SELECT COUNT(*) AS n FROM auction_extensions WHERE created_at > $1', [now - DAY]),
      many(pool, `
        SELECT a.*, r.reference_id FROM activity_log a JOIN rfqs r ON r.id = a.rfq_id
        WHERE a.created_at <= $1 ORDER BY a.created_at DESC, a.id DESC LIMIT 12`, [now]),
      // Average of each supplier's first quote, per RFQ.
      many(pool, `
        SELECT rfq_id, AVG(total_amount) AS avg_open FROM (
          SELECT DISTINCT ON (rfq_id, supplier_id) rfq_id, total_amount
          FROM bids ORDER BY rfq_id, supplier_id, submitted_at, id
        ) first_bids GROUP BY rfq_id`),
      // Bids per hour for the last 24 hours (bucket 0 is the oldest).
      many(pool, `
        SELECT FLOOR((submitted_at - $1) / $2)::int AS bucket, COUNT(*) AS n
        FROM bids WHERE submitted_at >= $1 GROUP BY bucket`, [hourStart - 23 * HOUR, HOUR]),
      // How many invited suppliers actually placed a bid, across British auctions that have started.
      one(pool, `
        SELECT COUNT(*) AS invited,
               COUNT(*) FILTER (WHERE EXISTS (
                 SELECT 1 FROM bids b WHERE b.rfq_id = rs.rfq_id AND b.supplier_id = rs.supplier_id)) AS bidding
        FROM rfq_suppliers rs JOIN rfqs r ON r.id = rs.rfq_id
        WHERE r.is_british_auction AND r.bid_start_at <= $1`, [now]),
    ]);

    const bidsByHour = Array.from({ length: 24 }, (_, i) => ({ hourStart: hourStart - (23 - i) * HOUR, count: 0 }));
    for (const row of hourRows) if (row.bucket >= 0 && row.bucket < 24) bidsByHour[row.bucket].count = row.n;

    const statusCounts = { ACTIVE: 0, UPCOMING: 0, CLOSED: 0, FORCE_CLOSED: 0 };
    for (const r of british) statusCounts[r.status]++;

    return {
      counts: {
        active: live.length,
        upcoming: british.filter((r) => r.status === 'UPCOMING').length,
        closingSoon: live.filter((r) => r.currentCloseAt - now <= 15 * MINUTE).length,
        bidsLast24h: bids24h.n,
        extensionsLast24h: ext24h.n,
        totalRfqs: british.length,
        participationPercent: participation.invited ? Math.round((participation.bidding / participation.invited) * 100) : null,
      },
      statusCounts,
      bidsByHour,
      liveAuctions: live,
      recentActivity: activityRows.map(mapActivity),
      results: buildResults(all, new Map(openingRows.map((r) => [r.rfq_id, r.avg_open]))),
    };
  }

  // Numbers for the success metrics in the brief: bids per RFQ, and how far the
  // final L1 price fell below the suppliers' opening quotes.
  function buildResults(allRfqs, openingAvg) {
    const finished = allRfqs.filter((r) => r.status === 'CLOSED' || r.status === 'FORCE_CLOSED');
    const avg = (list) => (list.length ? Math.round((list.reduce((s, v) => s + v, 0) / list.length) * 10) / 10 : null);

    function summarize(rows) {
      const drops = rows
        .filter((r) => r.bidCount > 0)
        .map((r) => {
          const open = openingAvg.get(r.id);
          return open ? ((open - r.lowestBid) / open) * 100 : 0;
        });
      return {
        rfqCount: rows.length,
        avgBidsPerRfq: avg(rows.map((r) => r.bidCount)),
        avgPriceDropPercent: avg(drops),
      };
    }

    const finishedBritish = finished.filter((r) => r.isBritishAuction);
    return {
      british: summarize(finishedBritish),
      standard: summarize(finished.filter((r) => !r.isBritishAuction)),
      extended: summarize(finishedBritish.filter((r) => r.extensionCount > 0)),
      notExtended: summarize(finishedBritish.filter((r) => r.extensionCount === 0)),
    };
  }

  return {
    listSuppliers,
    createSupplier,
    createRfq,
    listRfqs,
    getRfqDetails,
    submitBid,
    closeFinishedAuctions,
    getDashboard,
  };
}
