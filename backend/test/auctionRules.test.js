import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateTrigger, findRankChanges, getStatus, isInTriggerWindow, nextCloseTime, rankBids } from '../src/services/auctionRules.js';

const MIN = 60 * 1000;
const close = Date.parse('2026-12-01T18:00:00Z');
const rfq = {
  isBritishAuction: true,
  bidStartAt: close - 60 * MIN,
  currentCloseAt: close,
  forcedCloseAt: close + 20 * MIN,
  triggerWindowMinutes: 10,
  extensionMinutes: 5,
};

const row = (supplierId, totalAmount, submittedAt, bidId = supplierId) =>
  ({ supplierId, supplierName: `S${supplierId}`, totalAmount, submittedAt, bidId });

test('rankBids orders by total, then by who reached the price first', () => {
  const ranked = rankBids([row(1, 500, 30), row(2, 400, 50), row(3, 400, 20)]);
  assert.deepEqual(ranked.map((r) => [r.supplierId, r.rank]), [[3, 1], [2, 2], [1, 3]]);
});

test('getStatus handles every boundary', () => {
  assert.equal(getStatus(rfq, rfq.bidStartAt - 1), 'UPCOMING');
  assert.equal(getStatus(rfq, rfq.bidStartAt), 'ACTIVE');
  assert.equal(getStatus(rfq, close - 1), 'ACTIVE');
  assert.equal(getStatus(rfq, close), 'CLOSED', 'bidding stops exactly at the close time');
  assert.equal(getStatus({ ...rfq, currentCloseAt: rfq.forcedCloseAt }, rfq.forcedCloseAt), 'FORCE_CLOSED');
  assert.equal(getStatus({ ...rfq, isBritishAuction: false, forcedCloseAt: close }, close), 'CLOSED');
});

test('trigger window is [close - X, close)', () => {
  assert.equal(isInTriggerWindow(rfq, close - 10 * MIN - 1), false);
  assert.equal(isInTriggerWindow(rfq, close - 10 * MIN), true);
  assert.equal(isInTriggerWindow(rfq, close - 1), true);
  assert.equal(isInTriggerWindow(rfq, close), false);
});

test('findRankChanges ignores a new supplier joining at the bottom', () => {
  const before = rankBids([row(1, 100, 1), row(2, 200, 2)]);
  const after = rankBids([row(1, 100, 1), row(2, 200, 2), row(3, 300, 3)]);
  assert.deepEqual(findRankChanges(before, after), []);
});

test('findRankChanges sees everyone pushed down by a new L1', () => {
  const before = rankBids([row(1, 100, 1), row(2, 200, 2)]);
  const after = rankBids([row(1, 100, 1), row(2, 200, 2), row(3, 50, 3)]);
  assert.deepEqual(findRankChanges(before, after).map((c) => [c.supplierId, c.from, c.to]), [[1, 1, 2], [2, 2, 3]]);
});

test('BID_RECEIVED always triggers', () => {
  const r = evaluateTrigger('BID_RECEIVED', { before: [], after: [], bidderId: 1, bidderName: 'S1', windowMinutes: 10 });
  assert.equal(r.triggered, true);
  assert.match(r.reason, /New bid from S1/);
});

test('ANY_RANK_CHANGE triggers only when a rank moves', () => {
  const before = rankBids([row(1, 100, 1), row(2, 200, 2), row(3, 300, 3)]);
  // Supplier 3 lowers its price but stays L3.
  const same = rankBids([row(1, 100, 1), row(2, 200, 2), row(3, 250, 4, 4)]);
  assert.equal(evaluateTrigger('ANY_RANK_CHANGE', { before, after: same, bidderId: 3, bidderName: 'S3', windowMinutes: 10 }).triggered, false);
  // Supplier 3 jumps to L2.
  const moved = rankBids([row(1, 100, 1), row(2, 200, 2), row(3, 150, 4, 4)]);
  const r = evaluateTrigger('ANY_RANK_CHANGE', { before, after: moved, bidderId: 3, bidderName: 'S3', windowMinutes: 10 });
  assert.equal(r.triggered, true);
  assert.match(r.reason, /S3 moved from L3 to L2, 1 other supplier moved down/);
});

test('L1_CHANGE triggers only when the lowest bidder changes', () => {
  const before = rankBids([row(1, 100, 1), row(2, 200, 2), row(3, 300, 3)]);
  const l2Change = rankBids([row(1, 100, 1), row(2, 200, 2), row(3, 150, 4, 4)]);
  assert.equal(evaluateTrigger('L1_CHANGE', { before, after: l2Change, bidderId: 3, bidderName: 'S3', windowMinutes: 10 }).triggered, false);
  const l1Change = rankBids([row(1, 100, 1), row(2, 200, 2), row(3, 90, 4, 4)]);
  const r = evaluateTrigger('L1_CHANGE', { before, after: l1Change, bidderId: 3, bidderName: 'S3', windowMinutes: 10 });
  assert.equal(r.triggered, true);
  assert.match(r.reason, /L1 changed from S1 to S3/);
  // The very first bid has no L1 to replace.
  assert.equal(evaluateTrigger('L1_CHANGE', { before: [], after: rankBids([row(1, 100, 1)]), bidderId: 1, bidderName: 'S1', windowMinutes: 10 }).triggered, false);
});

test('nextCloseTime adds Y minutes and caps at the forced close', () => {
  assert.deepEqual(nextCloseTime(rfq), { newCloseAt: close + 5 * MIN, capped: false });
  assert.deepEqual(nextCloseTime({ ...rfq, currentCloseAt: close + 18 * MIN }), { newCloseAt: rfq.forcedCloseAt, capped: true });
  assert.deepEqual(nextCloseTime({ ...rfq, currentCloseAt: close + 15 * MIN }), { newCloseAt: rfq.forcedCloseAt, capped: false });
});
