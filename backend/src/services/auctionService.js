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
const STATUS_SQL = `CASE
  WHEN :now < r.bid_start_at THEN 'UPCOMING'
  WHEN :now < r.current_close_at THEN 'ACTIVE'
  WHEN r.is_british_auction = 1 AND r.current_close_at >= r.forced_close_at THEN 'FORCE_CLOSED'
  ELSE 'CLOSED' END`;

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
    isBritishAuction: row.is_british_auction === 1,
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

export function createAuctionService(db, { clock = () => Date.now() } = {}) {
  const q = {
    rfqById: db.prepare('SELECT * FROM rfqs WHERE id = ?'),
    latestBids: db.prepare(`
      SELECT b.*, s.name AS supplier_name, s.code AS supplier_code,
             (SELECT COUNT(*) FROM bids x WHERE x.rfq_id = b.rfq_id AND x.supplier_id = b.supplier_id) AS bid_count
      FROM bids b
      JOIN suppliers s ON s.id = b.supplier_id
      WHERE b.rfq_id = ?
        AND b.id = (SELECT x.id FROM bids x
                    WHERE x.rfq_id = b.rfq_id AND x.supplier_id = b.supplier_id
                    ORDER BY x.submitted_at DESC, x.id DESC LIMIT 1)`),
    supplierLastBid: db.prepare(`
      SELECT * FROM bids WHERE rfq_id = ? AND supplier_id = ?
      ORDER BY submitted_at DESC, id DESC LIMIT 1`),
    bidByClientId: db.prepare('SELECT * FROM bids WHERE rfq_id = ? AND client_bid_id = ?'),
    isInvited: db.prepare('SELECT 1 FROM rfq_suppliers WHERE rfq_id = ? AND supplier_id = ?'),
    supplierById: db.prepare('SELECT * FROM suppliers WHERE id = ?'),
    insertBid: db.prepare(`
      INSERT INTO bids (rfq_id, supplier_id, carrier_name, freight_charges, origin_charges,
        destination_charges, total_amount, transit_days, quote_valid_until, notes, client_bid_id, submitted_at)
      VALUES (:rfqId, :supplierId, :carrierName, :freightCharges, :originCharges,
        :destinationCharges, :totalAmount, :transitDays, :quoteValidUntil, :notes, :clientBidId, :now)`),
    setBidRank: db.prepare('UPDATE bids SET rank_after_bid = ? WHERE id = ?'),
    extendRfq: db.prepare(`
      UPDATE rfqs SET current_close_at = :newCloseAt, extension_count = extension_count + 1
      WHERE id = :id AND current_close_at = :previousCloseAt AND :newCloseAt <= forced_close_at`),
    insertExtension: db.prepare(`
      INSERT INTO auction_extensions (rfq_id, bid_id, trigger_type, previous_close_at, new_close_at,
        capped_at_forced, reason, created_at)
      VALUES (:rfqId, :bidId, :triggerType, :previousCloseAt, :newCloseAt, :capped, :reason, :now)`),
    log: db.prepare(`
      INSERT INTO activity_log (rfq_id, event_type, bid_id, supplier_id, extension_id, message, created_at)
      VALUES (:rfqId, :eventType, :bidId, :supplierId, :extensionId, :message, :createdAt)`),
  };

  function log(entry) {
    q.log.run({ bidId: null, supplierId: null, extensionId: null, ...entry });
  }

  function loadRfq(id) {
    const row = q.rfqById.get(id);
    if (!row) throw notFound(`RFQ ${id} was not found`);
    return mapRfq(row);
  }

  function currentRanking(rfqId) {
    return rankBids(
      q.latestBids.all(rfqId).map((row) => ({ ...mapBid(row), bidCount: row.bid_count }))
    );
  }

  // ---------- Suppliers ----------

  function listSuppliers() {
    return db.prepare(`
      SELECT s.*,
        (SELECT COUNT(*) FROM rfq_suppliers rs WHERE rs.supplier_id = s.id) AS rfq_count,
        (SELECT COUNT(*) FROM bids b WHERE b.supplier_id = s.id) AS bid_count
      FROM suppliers s ORDER BY s.name`).all().map((row) => ({
      id: row.id,
      name: row.name,
      code: row.code,
      contactEmail: row.contact_email,
      rfqCount: row.rfq_count,
      bidCount: row.bid_count,
      createdAt: row.created_at,
    }));
  }

  function createSupplier(input) {
    const data = validateSupplier(input);
    if (db.prepare('SELECT 1 FROM suppliers WHERE code = ?').get(data.code)) {
      throw conflict('DUPLICATE_CODE', `Supplier code ${data.code} is already used`);
    }
    const result = db.prepare('INSERT INTO suppliers (name, code, contact_email, created_at) VALUES (?, ?, ?, ?)')
      .run(data.name, data.code, data.contactEmail, clock());
    return listSuppliers().find((s) => s.id === Number(result.lastInsertRowid));
  }

  // ---------- RFQs ----------

  function nextReferenceId() {
    const year = new Date(clock()).getUTCFullYear();
    const row = db.prepare('SELECT COUNT(*) AS n FROM rfqs').get();
    let n = row.n + 1;
    while (db.prepare('SELECT 1 FROM rfqs WHERE reference_id = ?').get(`RFQ-${year}-${String(n).padStart(4, '0')}`)) n++;
    return `RFQ-${year}-${String(n).padStart(4, '0')}`;
  }

  function createRfq(input) {
    const now = clock();
    const data = validateRfq(input, now);

    return withTransaction(db, () => {
      const referenceId = data.referenceId ?? nextReferenceId();
      if (db.prepare('SELECT 1 FROM rfqs WHERE reference_id = ?').get(referenceId)) {
        throw new AppError(409, 'DUPLICATE_REFERENCE', `Reference ID ${referenceId} is already used`,
          { referenceId: 'This reference ID is already used' });
      }
      const placeholders = data.supplierIds.map(() => '?').join(',');
      const found = db.prepare(`SELECT id FROM suppliers WHERE id IN (${placeholders})`).all(...data.supplierIds);
      if (found.length !== data.supplierIds.length) {
        throw new AppError(400, 'VALIDATION_ERROR', 'One or more suppliers do not exist',
          { supplierIds: 'One or more suppliers do not exist' });
      }

      const result = db.prepare(`
        INSERT INTO rfqs (reference_id, name, origin, destination, cargo_details, currency, pickup_date,
          is_british_auction, bid_start_at, bid_close_at, current_close_at, forced_close_at,
          trigger_window_minutes, extension_minutes, trigger_type, created_at)
        VALUES (:referenceId, :name, :origin, :destination, :cargoDetails, :currency, :pickupDate,
          :isBritish, :bidStartAt, :bidCloseAt, :bidCloseAt, :forcedCloseAt,
          :triggerWindowMinutes, :extensionMinutes, :triggerType, :now)`).run({
        referenceId,
        name: data.name,
        origin: data.origin,
        destination: data.destination,
        cargoDetails: data.cargoDetails,
        currency: data.currency,
        pickupDate: data.pickupDate,
        isBritish: data.isBritishAuction ? 1 : 0,
        bidStartAt: data.bidStartAt,
        bidCloseAt: data.bidCloseAt,
        forcedCloseAt: data.forcedCloseAt,
        triggerWindowMinutes: data.triggerWindowMinutes,
        extensionMinutes: data.extensionMinutes,
        triggerType: data.triggerType,
        now,
      });
      const rfqId = Number(result.lastInsertRowid);

      const invite = db.prepare('INSERT INTO rfq_suppliers (rfq_id, supplier_id, invited_at) VALUES (?, ?, ?)');
      for (const supplierId of data.supplierIds) invite.run(rfqId, supplierId, now);

      const config = data.isBritishAuction
        ? `British auction: X = ${data.triggerWindowMinutes} min, Y = ${data.extensionMinutes} min, trigger: ${TRIGGER_LABELS[data.triggerType]}`
        : 'Standard RFQ (no extensions)';
      log({
        rfqId,
        eventType: 'RFQ_CREATED',
        message: `RFQ created with ${data.supplierIds.length} invited suppliers. ${config}`,
        createdAt: now,
      });
      return loadRfq(rfqId);
    });
  }

  function listRfqs({ status, search, type = 'british' } = {}) {
    closeFinishedAuctions();
    const now = clock();
    const where = [];
    const params = { now };
    if (type === 'british') where.push('r.is_british_auction = 1');
    if (type === 'standard') where.push('r.is_british_auction = 0');
    if (status) {
      where.push(`(${STATUS_SQL}) = :status`);
      params.status = status;
    }
    if (search) {
      where.push(`(r.reference_id LIKE :search OR r.name LIKE :search OR r.origin LIKE :search OR r.destination LIKE :search)`);
      params.search = `%${search}%`;
    }
    const rows = db.prepare(`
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
        CASE WHEN :now < r.current_close_at THEN r.current_close_at END ASC,
        r.current_close_at DESC`).all(params);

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

  function getRfqDetails(id) {
    closeFinishedAuctions();
    const now = clock();
    const rfq = loadRfq(id);
    const ranking = currentRanking(id);
    const invitedSuppliers = db.prepare(`
      SELECT s.id, s.name, s.code FROM rfq_suppliers rs JOIN suppliers s ON s.id = rs.supplier_id
      WHERE rs.rfq_id = ? ORDER BY s.name`).all(id);
    const bids = db.prepare(`
      SELECT b.*, s.name AS supplier_name, s.code AS supplier_code
      FROM bids b JOIN suppliers s ON s.id = b.supplier_id
      WHERE b.rfq_id = ? ORDER BY b.submitted_at DESC, b.id DESC`).all(id).map(mapBid);
    const extensions = db.prepare(`
      SELECT * FROM auction_extensions WHERE rfq_id = ? ORDER BY created_at, id`).all(id).map((row) => ({
      id: row.id,
      bidId: row.bid_id,
      triggerType: row.trigger_type,
      previousCloseAt: row.previous_close_at,
      newCloseAt: row.new_close_at,
      cappedAtForced: row.capped_at_forced === 1,
      reason: row.reason,
      createdAt: row.created_at,
    }));
    const activity = db.prepare(`
      SELECT a.*, e.previous_close_at, e.new_close_at, e.capped_at_forced, e.reason
      FROM activity_log a LEFT JOIN auction_extensions e ON e.id = a.extension_id
      WHERE a.rfq_id = ? ORDER BY a.created_at DESC, a.id DESC`).all(id).map(mapActivity);

    return {
      rfq: { ...rfq, status: getStatus(rfq, now), inTriggerWindow: rfq.isBritishAuction && isInTriggerWindow(rfq, now) },
      ranking,
      invitedSuppliers,
      bids,
      extensions,
      activity,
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
      extension: row.extension_id
        ? {
            previousCloseAt: row.previous_close_at,
            newCloseAt: row.new_close_at,
            cappedAtForced: row.capped_at_forced === 1,
            reason: row.reason,
          }
        : null,
    };
  }

  // ---------- Bidding ----------

  // Places a bid and applies the extension rules, all in one write transaction.
  // The time is read after the lock is taken, so bid order and bid timestamps always agree.
  function submitBid(rfqId, input) {
    const data = validateBid(input, clock());

    return withTransaction(db, () => {
      const now = clock();
      const rfq = loadRfq(rfqId);

      // Same client bid ID sent twice (double click, retry): return the bid we already saved.
      if (data.clientBidId) {
        const existing = q.bidByClientId.get(rfqId, data.clientBidId);
        if (existing) {
          if (existing.supplier_id !== data.supplierId) {
            throw conflict('DUPLICATE_BID', 'This bid ID was already used');
          }
          return { duplicate: true, bid: mapBid(existing), extension: null, ranking: currentRanking(rfqId), rfq: { ...rfq, status: getStatus(rfq, now) } };
        }
      }

      const status = getStatus(rfq, now);
      if (status === 'UPCOMING') throw conflict('NOT_STARTED', 'Bidding has not started yet');
      if (status !== 'ACTIVE') throw conflict('AUCTION_CLOSED', 'Bidding is closed for this RFQ');

      const supplier = q.supplierById.get(data.supplierId);
      if (!supplier) throw notFound('Supplier was not found');
      if (!q.isInvited.get(rfqId, data.supplierId)) throw forbidden(`${supplier.name} is not invited to this RFQ`);

      const lastBid = q.supplierLastBid.get(rfqId, data.supplierId);
      if (lastBid && data.totalAmount >= lastBid.total_amount) {
        throw new AppError(422, 'BID_NOT_LOWER',
          `Your new total must be lower than your last bid of ${formatMoney(lastBid.total_amount, rfq.currency)}`,
          { freightCharges: 'New total must be lower than your last bid' });
      }

      const before = currentRanking(rfqId);
      const inserted = q.insertBid.run({
        rfqId,
        supplierId: data.supplierId,
        carrierName: data.carrierName,
        freightCharges: data.freightCharges,
        originCharges: data.originCharges,
        destinationCharges: data.destinationCharges,
        totalAmount: data.totalAmount,
        transitDays: data.transitDays,
        quoteValidUntil: data.quoteValidUntil,
        notes: data.notes,
        clientBidId: data.clientBidId,
        now,
      });
      const bidId = Number(inserted.lastInsertRowid);
      const after = currentRanking(rfqId);
      const myRank = after.find((r) => r.supplierId === data.supplierId).rank;
      q.setBidRank.run(myRank, bidId);

      log({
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
          log({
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
          const updated = q.extendRfq.run({ id: rfqId, newCloseAt, previousCloseAt: rfq.currentCloseAt });
          if (updated.changes !== 1) {
            // Should never happen inside the transaction; fail loudly instead of saving a wrong state.
            throw new AppError(500, 'EXTENSION_FAILED', 'Could not extend the auction, please retry');
          }
          const ext = q.insertExtension.run({
            rfqId, bidId, triggerType: rfq.triggerType,
            previousCloseAt: rfq.currentCloseAt, newCloseAt, capped: capped ? 1 : 0, reason, now,
          });
          const extensionId = Number(ext.lastInsertRowid);
          const addedMinutes = Math.round((newCloseAt - rfq.currentCloseAt) / MINUTE * 10) / 10;
          log({
            rfqId,
            eventType: 'TIME_EXTENDED',
            bidId,
            supplierId: data.supplierId,
            extensionId,
            message: `Auction extended by ${addedMinutes} min. ${reason}`,
            createdAt: now,
          });
          extension = { id: extensionId, previousCloseAt: rfq.currentCloseAt, newCloseAt, cappedAtForced: capped, reason };
        }
      }

      const savedBid = db.prepare(`
        SELECT b.*, s.name AS supplier_name, s.code AS supplier_code
        FROM bids b JOIN suppliers s ON s.id = b.supplier_id WHERE b.id = ?`).get(bidId);
      const updatedRfq = loadRfq(rfqId);
      return {
        duplicate: false,
        bid: mapBid(savedBid),
        rank: myRank,
        extension,
        limitReached,
        ranking: currentRanking(rfqId),
        rfq: { ...updatedRfq, status: getStatus(updatedRfq, now) },
      };
    });
  }

  // ---------- Closing ----------

  // Records the close of every auction whose close time has passed.
  // The status itself is always worked out from the times; this only writes the log entry once.
  function closeFinishedAuctions() {
    const now = clock();
    const due = db.prepare('SELECT * FROM rfqs WHERE final_status IS NULL AND current_close_at <= ?').all(now);
    if (due.length === 0) return 0;

    return withTransaction(db, () => {
      let closed = 0;
      for (const row of due) {
        const rfq = mapRfq(row);
        const status = getStatus(rfq, now);
        const marked = db.prepare(`
          UPDATE rfqs SET final_status = ?, closed_at = current_close_at
          WHERE id = ? AND final_status IS NULL AND current_close_at <= ?`).run(status, rfq.id, now);
        if (marked.changes !== 1) continue;

        const l1 = currentRanking(rfq.id)[0];
        const result = l1 ? `L1: ${l1.supplierName} at ${formatMoney(l1.totalAmount, rfq.currency)}` : 'No bids were received';
        log({
          rfqId: rfq.id,
          eventType: status === 'FORCE_CLOSED' ? 'AUCTION_FORCE_CLOSED' : 'AUCTION_CLOSED',
          message: status === 'FORCE_CLOSED'
            ? `Auction force closed at the forced close time. ${result}`
            : `Auction closed. ${result}`,
          createdAt: rfq.currentCloseAt,
        });
        closed++;
      }
      return closed;
    });
  }

  // ---------- Dashboard ----------

  function getDashboard() {
    const all = listRfqs({ type: 'all' });
    const now = clock();
    const british = all.filter((r) => r.isBritishAuction);
    const live = british.filter((r) => r.status === 'ACTIVE');

    const counts = {
      active: live.length,
      upcoming: british.filter((r) => r.status === 'UPCOMING').length,
      closingSoon: live.filter((r) => r.currentCloseAt - now <= 15 * MINUTE).length,
      bidsLast24h: db.prepare('SELECT COUNT(*) AS n FROM bids WHERE submitted_at > ?').get(now - DAY).n,
      extensionsLast24h: db.prepare('SELECT COUNT(*) AS n FROM auction_extensions WHERE created_at > ?').get(now - DAY).n,
    };

    const recentActivity = db.prepare(`
      SELECT a.*, r.reference_id, NULL AS previous_close_at, NULL AS new_close_at, NULL AS capped_at_forced, NULL AS reason
      FROM activity_log a JOIN rfqs r ON r.id = a.rfq_id
      WHERE a.created_at <= ?
      ORDER BY a.created_at DESC, a.id DESC LIMIT 12`).all(now).map((row) => ({ ...mapActivity(row), extension: null }));

    return { counts, liveAuctions: live, recentActivity, results: buildResults(all) };
  }

  // Numbers for the success metrics in the brief: bids per RFQ, and how far the
  // final L1 price fell below the suppliers' opening quotes.
  function buildResults(allRfqs) {
    const finished = allRfqs.filter((r) => r.status === 'CLOSED' || r.status === 'FORCE_CLOSED');
    const openingAvg = db.prepare(`
      SELECT AVG(b.total_amount) AS avg_open FROM bids b
      WHERE b.rfq_id = ? AND b.id = (SELECT x.id FROM bids x WHERE x.rfq_id = b.rfq_id AND x.supplier_id = b.supplier_id
                                     ORDER BY x.submitted_at, x.id LIMIT 1)`);

    function summarize(rows) {
      const withBids = rows.filter((r) => r.bidCount > 0);
      const drops = withBids.map((r) => {
        const open = openingAvg.get(r.id).avg_open;
        return open ? ((open - r.lowestBid) / open) * 100 : 0;
      });
      const avg = (list) => (list.length ? Math.round((list.reduce((s, v) => s + v, 0) / list.length) * 10) / 10 : null);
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
