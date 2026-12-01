import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIN, T0, bidAt, createAuction, iso, setup } from './helpers.js';

const errorCode = (code) => (err) => err.code === code;
const fieldError = (field) => (err) => Boolean(err.fieldErrors?.[field]);

test('RFQ validation: forced close must be after close, close after start', async () => {
  const ctx = await setup();
  await assert.rejects(createAuction(ctx, { forcedCloseAt: iso(T0) }), fieldError('forcedCloseAt'));
  await assert.rejects(createAuction(ctx, { forcedCloseAt: iso(T0 - MIN) }), fieldError('forcedCloseAt'));
  await assert.rejects(createAuction(ctx, { bidStartAt: iso(T0 + MIN) }), fieldError('bidCloseAt'));
  await assert.rejects(createAuction(ctx, { triggerType: 'SOMETHING' }), fieldError('triggerType'));
  await assert.rejects(createAuction(ctx, { triggerWindowMinutes: 0 }), fieldError('triggerWindowMinutes'));
  await assert.rejects(createAuction(ctx, { supplierIds: [ctx.suppliers[0].id] }), fieldError('supplierIds'));
  await assert.rejects(createAuction(ctx, { supplierIds: [ctx.suppliers[0].id, 999] }), fieldError('supplierIds'));
});

test('RFQ gets an auto reference ID and duplicate reference IDs are rejected', async () => {
  const ctx = await setup();
  const rfq = await createAuction(ctx);
  assert.match(rfq.referenceId, /^RFQ-2026-\d{4}$/);
  assert.equal(rfq.currentCloseAt, T0);
  assert.equal(typeof rfq.currentCloseAt, 'number', 'BIGINT comes back as a number');
  assert.equal(rfq.pickupDate, '2026-12-05', 'DATE comes back as a plain string');
  await assert.rejects(createAuction(ctx, { referenceId: rfq.referenceId }), errorCode('DUPLICATE_REFERENCE'));
});

test('duplicate supplier code is rejected', async () => {
  const ctx = await setup();
  await assert.rejects(ctx.service.createSupplier({ name: 'Copy', code: 's1' }), errorCode('DUPLICATE_CODE'));
});

test('ranking uses each supplier\'s latest bid and keeps the full history', async () => {
  const ctx = await setup();
  const rfq = await createAuction(ctx);
  const [a, b, c] = ctx.suppliers;
  await bidAt(ctx, rfq.id, T0 - 50 * MIN, a, 5000);
  await bidAt(ctx, rfq.id, T0 - 45 * MIN, b, 4800);
  await bidAt(ctx, rfq.id, T0 - 40 * MIN, c, 5200);
  const res = await bidAt(ctx, rfq.id, T0 - 35 * MIN, a, 4700);
  assert.equal(res.rank, 1);
  assert.deepEqual(res.ranking.map((r) => [r.supplierName, r.rank, r.totalAmount]), [
    ['Alpha Freight', 1, 470000],
    ['Bravo Cargo', 2, 480000],
    ['Charlie Logistics', 3, 520000],
  ]);
  const details = await ctx.service.getRfqDetails(rfq.id);
  assert.equal(details.bids.length, 4, 'old bids are kept');
  assert.equal(details.extensions.length, 0, 'bids outside the window never extend');
  assert.equal(details.ranking.find((r) => r.supplierName === 'Alpha Freight').bidCount, 2);
});

test('bid rules: start time, lower than own last bid, invited only', async () => {
  const ctx = await setup();
  const rfq = await createAuction(ctx, { supplierIds: ctx.suppliers.slice(0, 2).map((s) => s.id) });
  const [a, , , outsider] = ctx.suppliers;
  await assert.rejects(bidAt(ctx, rfq.id, T0 - 61 * MIN, a, 5000), errorCode('NOT_STARTED'));
  await bidAt(ctx, rfq.id, T0 - 60 * MIN, a, 5000); // exactly at start is allowed
  await assert.rejects(bidAt(ctx, rfq.id, T0 - 50 * MIN, a, 5000), errorCode('BID_NOT_LOWER'));
  await assert.rejects(bidAt(ctx, rfq.id, T0 - 50 * MIN, a, 5100), errorCode('BID_NOT_LOWER'));
  await assert.rejects(bidAt(ctx, rfq.id, T0 - 50 * MIN, outsider, 4000), errorCode('NOT_INVITED'));
  await assert.rejects(bidAt(ctx, rfq.id, T0 - 50 * MIN, a, 4000, { freightCharges: -1 }), errorCode('VALIDATION_ERROR'));
  await assert.rejects(bidAt(ctx, rfq.id, T0 - 50 * MIN, a, 4000, { transitDays: 0 }), errorCode('VALIDATION_ERROR'));
  await assert.rejects(bidAt(ctx, rfq.id, T0 - 50 * MIN, a, 4000, { freightCharges: 10.555 }), errorCode('VALIDATION_ERROR'));
  await assert.rejects(bidAt(ctx, 99999, T0 - 50 * MIN, a, 4000), errorCode('NOT_FOUND'));
});

test('bid exactly at the close time is rejected, one ms before is accepted', async () => {
  const ctx = await setup();
  const rfq = await createAuction(ctx);
  const [a, b] = ctx.suppliers;
  await bidAt(ctx, rfq.id, T0 - 50 * MIN, a, 5000);
  const last = await bidAt(ctx, rfq.id, T0 - 1, b, 4900);
  assert.equal(last.extension.newCloseAt, T0 + 5 * MIN);
  await assert.rejects(bidAt(ctx, rfq.id, T0 + 5 * MIN, a, 4000), errorCode('AUCTION_CLOSED'));
});

test('BID_RECEIVED: any bid inside the window extends, a bid before the window does not', async () => {
  const ctx = await setup();
  const rfq = await createAuction(ctx, { triggerType: 'BID_RECEIVED' });
  const [a, b] = ctx.suppliers;
  const early = await bidAt(ctx, rfq.id, T0 - 10 * MIN - 1, a, 5000);
  assert.equal(early.extension, null);
  const atWindowStart = await bidAt(ctx, rfq.id, T0 - 10 * MIN, b, 6000); // L2 bid, still a bid
  assert.equal(atWindowStart.extension.previousCloseAt, T0);
  assert.equal(atWindowStart.extension.newCloseAt, T0 + 5 * MIN);
  assert.match(atWindowStart.extension.reason, /New bid from Bravo Cargo/);
});

test('ANY_RANK_CHANGE: extends on a rank change, not on a bid that keeps ranks the same', async () => {
  const ctx = await setup();
  const rfq = await createAuction(ctx, { triggerType: 'ANY_RANK_CHANGE' });
  const [a, b, c, d] = ctx.suppliers;
  await bidAt(ctx, rfq.id, T0 - 50 * MIN, a, 4000);
  await bidAt(ctx, rfq.id, T0 - 49 * MIN, b, 5000);
  await bidAt(ctx, rfq.id, T0 - 48 * MIN, c, 6000);

  assert.equal((await bidAt(ctx, rfq.id, T0 - 5 * MIN, c, 5500)).extension, null, 'still L3');
  assert.equal((await bidAt(ctx, rfq.id, T0 - 4 * MIN, d, 7000)).extension, null, 'joining at the bottom does not move anyone');

  const change = await bidAt(ctx, rfq.id, T0 - 3 * MIN, c, 4500); // L3 -> L2
  assert.equal(change.extension.newCloseAt, T0 + 5 * MIN);
  assert.match(change.extension.reason, /Charlie Logistics moved from L3 to L2/);
});

test('L1_CHANGE: extends only when the lowest bidder changes', async () => {
  const ctx = await setup();
  const rfq = await createAuction(ctx, { triggerType: 'L1_CHANGE' });
  const [a, b, c] = ctx.suppliers;
  await bidAt(ctx, rfq.id, T0 - 50 * MIN, a, 4000);
  await bidAt(ctx, rfq.id, T0 - 49 * MIN, b, 5000);
  await bidAt(ctx, rfq.id, T0 - 48 * MIN, c, 6000);

  assert.equal((await bidAt(ctx, rfq.id, T0 - 5 * MIN, c, 4500)).extension, null, 'L3 -> L2 is not an L1 change');
  assert.equal((await bidAt(ctx, rfq.id, T0 - 4 * MIN, a, 3900)).extension, null, 'L1 improving its own price is not a change');
  const change = await bidAt(ctx, rfq.id, T0 - 3 * MIN, b, 3800);
  assert.equal(change.rank, 1);
  assert.match(change.extension.reason, /L1 changed from Alpha Freight to Bravo Cargo/);
});

test('consecutive extensions stop at the forced close time', async () => {
  const ctx = await setup();
  // close T0, forced T0+12, Y = 5: T0 -> T0+5 -> T0+10 -> T0+12 (capped) -> no more
  const rfq = await createAuction(ctx, { forcedCloseAt: iso(T0 + 12 * MIN), triggerType: 'BID_RECEIVED' });
  const [a, b] = ctx.suppliers;
  const closes = [];
  let price = 5000;
  const times = [T0 - 1 * MIN, T0 + 1 * MIN, T0 + 6 * MIN, T0 + 11 * MIN];
  for (const [i, time] of times.entries()) {
    const res = await bidAt(ctx, rfq.id, time, i % 2 ? b : a, (price -= 100));
    closes.push(res.rfq.currentCloseAt);
    if (i === 2) assert.equal(res.extension.cappedAtForced, true);
    if (i === 3) {
      assert.equal(res.extension, null);
      assert.equal(res.limitReached, true);
    }
  }
  assert.deepEqual(closes, [T0 + 5 * MIN, T0 + 10 * MIN, T0 + 12 * MIN, T0 + 12 * MIN]);
  await assert.rejects(bidAt(ctx, rfq.id, T0 + 12 * MIN, a, 1000), errorCode('AUCTION_CLOSED'));

  ctx.clock.now = T0 + 13 * MIN;
  const details = await ctx.service.getRfqDetails(rfq.id);
  assert.equal(details.rfq.status, 'FORCE_CLOSED');
  assert.equal(details.rfq.extensionCount, 3);
  assert.ok(details.extensions.every((e) => e.newCloseAt <= details.rfq.forcedCloseAt));
  const types = details.activity.map((e) => e.eventType);
  assert.equal(types.filter((t) => t === 'AUCTION_FORCE_CLOSED').length, 1);
  assert.equal(types.filter((t) => t === 'EXTENSION_LIMIT_REACHED').length, 1);
});

test('the close event is written once and the status is CLOSED when not at forced close', async () => {
  const ctx = await setup();
  const rfq = await createAuction(ctx);
  await bidAt(ctx, rfq.id, T0 - 30 * MIN, ctx.suppliers[0], 5000);
  ctx.clock.now = T0 + MIN;
  assert.equal(await ctx.service.closeFinishedAuctions(), 1);
  assert.equal(await ctx.service.closeFinishedAuctions(), 0);
  const details = await ctx.service.getRfqDetails(rfq.id);
  assert.equal(details.rfq.status, 'CLOSED');
  const closeEvents = details.activity.filter((e) => e.eventType === 'AUCTION_CLOSED');
  assert.equal(closeEvents.length, 1);
  assert.equal(closeEvents[0].createdAt, T0, 'logged at the real close time');
  assert.match(closeEvents[0].message, /L1: Alpha Freight/);
});

test('standard RFQ (British auction off) never extends', async () => {
  const ctx = await setup();
  const rfq = await createAuction(ctx, { isBritishAuction: false, forcedCloseAt: undefined });
  assert.equal(rfq.forcedCloseAt, rfq.bidCloseAt);
  assert.equal(rfq.triggerType, null);
  const res = await bidAt(ctx, rfq.id, T0 - MIN, ctx.suppliers[0], 5000);
  assert.equal(res.extension, null);
  ctx.clock.now = T0;
  assert.equal((await ctx.service.getRfqDetails(rfq.id)).rfq.status, 'CLOSED');
});

test('the same client bid ID is saved once', async () => {
  const ctx = await setup();
  const rfq = await createAuction(ctx);
  const first = await bidAt(ctx, rfq.id, T0 - 5 * MIN, ctx.suppliers[0], 5000, { clientBidId: 'abc-1' });
  const again = await bidAt(ctx, rfq.id, T0 - 5 * MIN, ctx.suppliers[0], 5000, { clientBidId: 'abc-1' });
  assert.equal(again.duplicate, true);
  assert.equal(again.bid.bidId, first.bid.bidId);
  const details = await ctx.service.getRfqDetails(rfq.id);
  assert.equal(details.bids.length, 1);
  assert.equal(details.extensions.length, 1, 'retry did not extend a second time');
  await assert.rejects(
    bidAt(ctx, rfq.id, T0 - 4 * MIN, ctx.suppliers[1], 4000, { clientBidId: 'abc-1' }),
    errorCode('DUPLICATE_BID')
  );
});

test('the database rejects bad data even without the validator', async () => {
  const ctx = await setup();
  // Forced close earlier than the close time.
  await assert.rejects(ctx.pool.query(`
    INSERT INTO rfqs (reference_id, name, origin, destination, pickup_date, bid_start_at, bid_close_at,
      current_close_at, forced_close_at, trigger_window_minutes, extension_minutes, trigger_type, created_at)
    VALUES ('X-1', 'n', 'o', 'd', '2026-12-05', 1, 100, 100, 50, 10, 5, 'BID_RECEIVED', 1)`), { code: '23514' });

  // A bid from a supplier who is not invited (composite foreign key).
  const rfq = await createAuction(ctx, { supplierIds: ctx.suppliers.slice(0, 2).map((s) => s.id) });
  await assert.rejects(ctx.pool.query(`
    INSERT INTO bids (rfq_id, supplier_id, carrier_name, freight_charges, origin_charges, destination_charges,
      total_amount, transit_days, quote_valid_until, submitted_at)
    VALUES ($1, $2, 'X', 100, 0, 0, 100, 2, '2026-12-20', 1)`, [rfq.id, ctx.suppliers[3].id]), { code: '23503' });

  // A total that does not match its charges.
  await assert.rejects(ctx.pool.query(`
    INSERT INTO bids (rfq_id, supplier_id, carrier_name, freight_charges, origin_charges, destination_charges,
      total_amount, transit_days, quote_valid_until, submitted_at)
    VALUES ($1, $2, 'X', 100, 0, 0, 999, 2, '2026-12-20', 1)`, [rfq.id, ctx.suppliers[0].id]), { code: '23514' });
});
