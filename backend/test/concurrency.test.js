// Two separate connection pools (like two server instances) bid on the same
// auction at the same time, so many transactions really run in parallel in
// PostgreSQL. The row lock on the RFQ must keep rankings, close times and
// extensions consistent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAuctionService } from '../src/services/auctionService.js';
import { rankBids } from '../src/services/auctionRules.js';
import { createTestDatabase, openPool } from './helpers.js';

const MIN = 60 * 1000;
const BIDS_PER_SUPPLIER = 20;

test('parallel bids from two connection pools stay consistent', async () => {
  const url = await createTestDatabase();
  const serviceA = createAuctionService(openPool(url, 10));
  const serviceB = createAuctionService(openPool(url, 10));

  const s1 = await serviceA.createSupplier({ name: 'Pool One Freight', code: 'P1' });
  const s2 = await serviceA.createSupplier({ name: 'Pool Two Cargo', code: 'P2' });
  const now = Date.now();
  // The whole auction is inside the trigger window, so every bid triggers an extension.
  // close = now + 5 min, Y = 1 min, forced = now + 8 min -> exactly 3 extensions are possible.
  const rfq = await serviceA.createRfq({
    name: 'Concurrency test', origin: 'A', destination: 'B', pickupDate: '2027-01-10',
    bidStartAt: new Date(now - MIN).toISOString(),
    bidCloseAt: new Date(now + 5 * MIN).toISOString(),
    forcedCloseAt: new Date(now + 8 * MIN).toISOString(),
    triggerWindowMinutes: 30, extensionMinutes: 1, triggerType: 'BID_RECEIVED',
    supplierIds: [s1.id, s2.id],
  });

  // Each supplier fires all its bids at once. A bid can lose the race to a lower bid of its own
  // supplier and be rejected as "not lower"; that is correct behaviour, so count both outcomes.
  const fire = (service, supplierId, startPrice) => Promise.allSettled(
    Array.from({ length: BIDS_PER_SUPPLIER }, (_, i) => service.submitBid(rfq.id, {
      supplierId,
      carrierName: 'Test Airline Cargo',
      freightCharges: startPrice - i * 10,
      originCharges: 0,
      destinationCharges: 0,
      transitDays: 2,
      quoteValidUntil: '2027-01-31',
    }))
  );
  const results = (await Promise.all([fire(serviceA, s1.id, 10000), fire(serviceB, s2.id, 10050)])).flat();

  const accepted = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');
  for (const r of rejected) assert.equal(r.reason.code, 'BID_NOT_LOWER', `unexpected error: ${r.reason.message}`);
  assert.ok(accepted.length >= 2);

  const details = await serviceA.getRfqDetails(rfq.id);
  assert.equal(details.bids.length, accepted.length, 'every accepted bid was saved, nothing else');

  // Close time moved exactly 3 times and never past the forced close.
  assert.equal(details.rfq.extensionCount, 3);
  assert.equal(details.extensions.length, 3);
  assert.equal(details.rfq.currentCloseAt, details.rfq.forcedCloseAt);
  let expectedPrevious = rfq.bidCloseAt;
  for (const ext of details.extensions) {
    assert.equal(ext.previousCloseAt, expectedPrevious, 'extensions form one unbroken chain');
    assert.ok(ext.newCloseAt <= details.rfq.forcedCloseAt);
    expectedPrevious = ext.newCloseAt;
  }
  const limitEvents = details.activity.filter((a) => a.eventType === 'EXTENSION_LIMIT_REACHED');
  assert.equal(limitEvents.length, accepted.length - 3);

  // Replay every bid in saved order and check the stored rank after each one.
  const ordered = [...details.bids].sort((a, b) => a.submittedAt - b.submittedAt || a.bidId - b.bidId);
  const latest = new Map();
  for (const bid of ordered) {
    const previous = latest.get(bid.supplierId);
    if (previous) assert.ok(bid.totalAmount < previous.totalAmount, 'each supplier only went lower');
    latest.set(bid.supplierId, bid);
    const rank = rankBids([...latest.values()]).find((r) => r.supplierId === bid.supplierId).rank;
    assert.equal(bid.rankAfterBid, rank, `stored rank for bid ${bid.bidId}`);
  }
});
