import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIN, T0, bidAt, createAuction, iso, setup } from './helpers.js';

const errorCode = (code) => (err) => err.code === code;

test('RFQ validation: forced close must be after close, close after start', () => {
  const ctx = setup();
  assert.throws(() => createAuction(ctx, { forcedCloseAt: iso(T0) }), (err) => Boolean(err.fieldErrors?.forcedCloseAt));
  assert.throws(() => createAuction(ctx, { forcedCloseAt: iso(T0 - MIN) }), (err) => Boolean(err.fieldErrors?.forcedCloseAt));
  assert.throws(() => createAuction(ctx, { bidStartAt: iso(T0 + MIN) }), (err) => Boolean(err.fieldErrors?.bidCloseAt));
  assert.throws(() => createAuction(ctx, { triggerType: 'SOMETHING' }), (err) => Boolean(err.fieldErrors?.triggerType));
  assert.throws(() => createAuction(ctx, { triggerWindowMinutes: 0 }), (err) => Boolean(err.fieldErrors?.triggerWindowMinutes));
  assert.throws(() => createAuction(ctx, { supplierIds: [ctx.suppliers[0].id] }), (err) => Boolean(err.fieldErrors?.supplierIds));
  assert.throws(() => createAuction(ctx, { supplierIds: [ctx.suppliers[0].id, 999] }), (err) => Boolean(err.fieldErrors?.supplierIds));
});

test('RFQ gets an auto reference ID and duplicate reference IDs are rejected', () => {
  const ctx = setup();
  const rfq = createAuction(ctx);
  assert.match(rfq.referenceId, /^RFQ-2026-\d{4}$/);
  assert.equal(rfq.currentCloseAt, T0);
  assert.throws(() => createAuction(ctx, { referenceId: rfq.referenceId }), errorCode('DUPLICATE_REFERENCE'));
});

test('ranking uses each supplier\'s latest bid and keeps the full history', () => {
  const ctx = setup();
  const rfq = createAuction(ctx);
  const [a, b, c] = ctx.suppliers;
  bidAt(ctx, rfq.id, T0 - 50 * MIN, a, 5000);
  bidAt(ctx, rfq.id, T0 - 45 * MIN, b, 4800);
  bidAt(ctx, rfq.id, T0 - 40 * MIN, c, 5200);
  const res = bidAt(ctx, rfq.id, T0 - 35 * MIN, a, 4700);
  assert.equal(res.rank, 1);
  assert.deepEqual(res.ranking.map((r) => [r.supplierName, r.rank, r.totalAmount]), [
    ['Alpha Freight', 1, 470000],
    ['Bravo Cargo', 2, 480000],
    ['Charlie Logistics', 3, 520000],
  ]);
  const details = ctx.service.getRfqDetails(rfq.id);
  assert.equal(details.bids.length, 4, 'old bids are kept');
  assert.equal(details.extensions.length, 0, 'bids outside the window never extend');
});

test('bid rules: start time, lower than own last bid, invited only', () => {
  const ctx = setup();
  const rfq = createAuction(ctx, { supplierIds: ctx.suppliers.slice(0, 2).map((s) => s.id) });
  const [a, , , outsider] = ctx.suppliers;
  assert.throws(() => bidAt(ctx, rfq.id, T0 - 61 * MIN, a, 5000), errorCode('NOT_STARTED'));
  bidAt(ctx, rfq.id, T0 - 60 * MIN, a, 5000); // exactly at start is allowed
  assert.throws(() => bidAt(ctx, rfq.id, T0 - 50 * MIN, a, 5000), errorCode('BID_NOT_LOWER'));
  assert.throws(() => bidAt(ctx, rfq.id, T0 - 50 * MIN, a, 5100), errorCode('BID_NOT_LOWER'));
  assert.throws(() => bidAt(ctx, rfq.id, T0 - 50 * MIN, outsider, 4000), errorCode('NOT_INVITED'));
  assert.throws(() => bidAt(ctx, rfq.id, T0 - 50 * MIN, a, 4000, { freightCharges: -1 }), errorCode('VALIDATION_ERROR'));
  assert.throws(() => bidAt(ctx, rfq.id, T0 - 50 * MIN, a, 4000, { transitDays: 0 }), errorCode('VALIDATION_ERROR'));
  assert.throws(() => bidAt(ctx, rfq.id, T0 - 50 * MIN, a, 4000, { freightCharges: 10.555 }), errorCode('VALIDATION_ERROR'));
});

test('bid exactly at the close time is rejected, one ms before is accepted', () => {
  const ctx = setup();
  const rfq = createAuction(ctx);
  const [a, b] = ctx.suppliers;
  bidAt(ctx, rfq.id, T0 - 50 * MIN, a, 5000);
  const last = bidAt(ctx, rfq.id, T0 - 1, b, 4900);
  assert.equal(last.extension.newCloseAt, T0 + 5 * MIN);
  assert.throws(() => bidAt(ctx, rfq.id, T0 + 5 * MIN, a, 4000), errorCode('AUCTION_CLOSED'));
});

test('BID_RECEIVED: any bid inside the window extends, a bid before the window does not', () => {
  const ctx = setup();
  const rfq = createAuction(ctx, { triggerType: 'BID_RECEIVED' });
  const [a, b] = ctx.suppliers;
  const early = bidAt(ctx, rfq.id, T0 - 10 * MIN - 1, a, 5000);
  assert.equal(early.extension, null);
  const atWindowStart = bidAt(ctx, rfq.id, T0 - 10 * MIN, b, 6000); // L2 bid, still a bid
  assert.equal(atWindowStart.extension.previousCloseAt, T0);
  assert.equal(atWindowStart.extension.newCloseAt, T0 + 5 * MIN);
  assert.match(atWindowStart.extension.reason, /New bid from Bravo Cargo/);
});

test('ANY_RANK_CHANGE: extends on a rank change, not on a bid that keeps ranks the same', () => {
  const ctx = setup();
  const rfq = createAuction(ctx, { triggerType: 'ANY_RANK_CHANGE' });
  const [a, b, c] = ctx.suppliers;
  bidAt(ctx, rfq.id, T0 - 50 * MIN, a, 4000);
  bidAt(ctx, rfq.id, T0 - 49 * MIN, b, 5000);
  bidAt(ctx, rfq.id, T0 - 48 * MIN, c, 6000);

  const noChange = bidAt(ctx, rfq.id, T0 - 5 * MIN, c, 5500); // still L3
  assert.equal(noChange.extension, null);
  const newcomer = bidAt(ctx, rfq.id, T0 - 4 * MIN, ctx.suppliers[3], 7000); // joins at L4
  assert.equal(newcomer.extension, null, 'joining at the bottom does not move anyone');

  const change = bidAt(ctx, rfq.id, T0 - 3 * MIN, c, 4500); // L3 -> L2
  assert.equal(change.extension.newCloseAt, T0 + 5 * MIN);
  assert.match(change.extension.reason, /Charlie Logistics moved from L3 to L2/);
});

test('L1_CHANGE: extends only when the lowest bidder changes', () => {
  const ctx = setup();
  const rfq = createAuction(ctx, { triggerType: 'L1_CHANGE' });
  const [a, b, c] = ctx.suppliers;
  bidAt(ctx, rfq.id, T0 - 50 * MIN, a, 4000);
  bidAt(ctx, rfq.id, T0 - 49 * MIN, b, 5000);
  bidAt(ctx, rfq.id, T0 - 48 * MIN, c, 6000);

  assert.equal(bidAt(ctx, rfq.id, T0 - 5 * MIN, c, 4500).extension, null, 'L3 -> L2 is not an L1 change');
  assert.equal(bidAt(ctx, rfq.id, T0 - 4 * MIN, a, 3900).extension, null, 'L1 improving its own price is not a change');
  const change = bidAt(ctx, rfq.id, T0 - 3 * MIN, b, 3800);
  assert.equal(change.rank, 1);
  assert.match(change.extension.reason, /L1 changed from Alpha Freight to Bravo Cargo/);
});

test('consecutive extensions stop at the forced close time', () => {
  const ctx = setup();
  // close T0, forced T0+12, Y = 5: T0 -> T0+5 -> T0+10 -> T0+12 (capped) -> no more
  const rfq = createAuction(ctx, { forcedCloseAt: iso(T0 + 12 * MIN), triggerType: 'BID_RECEIVED' });
  const [a, b] = ctx.suppliers;
  const closes = [];
  let price = 5000;
  const times = [T0 - 1 * MIN, T0 + 1 * MIN, T0 + 6 * MIN, T0 + 11 * MIN];
  times.forEach((time, i) => {
    const res = bidAt(ctx, rfq.id, time, i % 2 ? b : a, (price -= 100));
    closes.push(res.rfq.currentCloseAt);
    if (i === 2) assert.equal(res.extension.cappedAtForced, true);
    if (i === 3) {
      assert.equal(res.extension, null);
      assert.equal(res.limitReached, true);
    }
  });
  assert.deepEqual(closes, [T0 + 5 * MIN, T0 + 10 * MIN, T0 + 12 * MIN, T0 + 12 * MIN]);
  assert.throws(() => bidAt(ctx, rfq.id, T0 + 12 * MIN, a, 1000), errorCode('AUCTION_CLOSED'));

  ctx.clock.now = T0 + 13 * MIN;
  const details = ctx.service.getRfqDetails(rfq.id);
  assert.equal(details.rfq.status, 'FORCE_CLOSED');
  assert.equal(details.rfq.extensionCount, 3);
  assert.ok(details.extensions.every((e) => e.newCloseAt <= details.rfq.forcedCloseAt));
  const types = details.activity.map((e) => e.eventType);
  assert.equal(types.filter((t) => t === 'AUCTION_FORCE_CLOSED').length, 1);
  assert.equal(types.filter((t) => t === 'EXTENSION_LIMIT_REACHED').length, 1);
});

test('the close event is written once and the status is CLOSED when not at forced close', () => {
  const ctx = setup();
  const rfq = createAuction(ctx);
  bidAt(ctx, rfq.id, T0 - 30 * MIN, ctx.suppliers[0], 5000);
  ctx.clock.now = T0 + MIN;
  assert.equal(ctx.service.closeFinishedAuctions(), 1);
  assert.equal(ctx.service.closeFinishedAuctions(), 0);
  const details = ctx.service.getRfqDetails(rfq.id);
  assert.equal(details.rfq.status, 'CLOSED');
  const closeEvents = details.activity.filter((e) => e.eventType === 'AUCTION_CLOSED');
  assert.equal(closeEvents.length, 1);
  assert.equal(closeEvents[0].createdAt, T0, 'logged at the real close time');
  assert.match(closeEvents[0].message, /L1: Alpha Freight/);
});

test('standard RFQ (British auction off) never extends', () => {
  const ctx = setup();
  const rfq = createAuction(ctx, { isBritishAuction: false, forcedCloseAt: undefined });
  assert.equal(rfq.forcedCloseAt, rfq.bidCloseAt);
  assert.equal(rfq.triggerType, null);
  const res = bidAt(ctx, rfq.id, T0 - MIN, ctx.suppliers[0], 5000);
  assert.equal(res.extension, null);
  ctx.clock.now = T0;
  assert.equal(ctx.service.getRfqDetails(rfq.id).rfq.status, 'CLOSED');
});

test('the same client bid ID is saved once', () => {
  const ctx = setup();
  const rfq = createAuction(ctx);
  const first = bidAt(ctx, rfq.id, T0 - 5 * MIN, ctx.suppliers[0], 5000, { clientBidId: 'abc-1' });
  const again = bidAt(ctx, rfq.id, T0 - 5 * MIN, ctx.suppliers[0], 5000, { clientBidId: 'abc-1' });
  assert.equal(again.duplicate, true);
  assert.equal(again.bid.bidId, first.bid.bidId);
  const details = ctx.service.getRfqDetails(rfq.id);
  assert.equal(details.bids.length, 1);
  assert.equal(details.extensions.length, 1, 'retry did not extend a second time');
  assert.throws(
    () => bidAt(ctx, rfq.id, T0 - 4 * MIN, ctx.suppliers[1], 4000, { clientBidId: 'abc-1' }),
    errorCode('DUPLICATE_BID')
  );
});

test('the database rejects a forced close earlier than the close time even without the validator', () => {
  const ctx = setup();
  assert.throws(() => ctx.db.prepare(`
    INSERT INTO rfqs (reference_id, name, origin, destination, pickup_date, bid_start_at, bid_close_at,
      current_close_at, forced_close_at, trigger_window_minutes, extension_minutes, trigger_type, created_at)
    VALUES ('X-1', 'n', 'o', 'd', '2026-12-05', 1, 100, 100, 50, 10, 5, 'BID_RECEIVED', 1)`).run(), /CHECK constraint failed/);
});
