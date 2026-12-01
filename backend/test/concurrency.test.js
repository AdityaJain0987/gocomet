// Two separate database connections (in two worker threads) bid on the same
// auction at the same time. This is what would happen with more than one server
// process. The write lock must keep rankings, close times and extensions consistent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { openDatabase } from '../src/db/connection.js';
import { createAuctionService } from '../src/services/auctionService.js';
import { rankBids } from '../src/services/auctionRules.js';

const MIN = 60 * 1000;
const BIDS_PER_WORKER = 20;

test('parallel bids from two connections stay consistent', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rfq-test-'));
  const dbPath = path.join(dir, 'test.db');
  const db = openDatabase(dbPath);
  const service = createAuctionService(db);

  const s1 = service.createSupplier({ name: 'Worker One Freight', code: 'W1' });
  const s2 = service.createSupplier({ name: 'Worker Two Cargo', code: 'W2' });
  const now = Date.now();
  // The whole auction is inside the trigger window, so every bid triggers an extension.
  // close = now + 5 min, Y = 1 min, forced = now + 8 min -> exactly 3 extensions are possible.
  const rfq = service.createRfq({
    name: 'Concurrency test', origin: 'A', destination: 'B', pickupDate: '2027-01-10',
    bidStartAt: new Date(now - MIN).toISOString(),
    bidCloseAt: new Date(now + 5 * MIN).toISOString(),
    forcedCloseAt: new Date(now + 8 * MIN).toISOString(),
    triggerWindowMinutes: 30, extensionMinutes: 1, triggerType: 'BID_RECEIVED',
    supplierIds: [s1.id, s2.id],
  });

  const runWorker = (supplierId, startPrice) => new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./bidWorker.js', import.meta.url), {
      workerData: { dbPath, rfqId: rfq.id, supplierId, startPrice, count: BIDS_PER_WORKER },
    });
    worker.once('message', resolve);
    worker.once('error', reject);
  });

  const results = await Promise.all([runWorker(s1.id, 10000), runWorker(s2.id, 10050)]);
  for (const r of results) assert.deepEqual(r.errors, [], 'no bid failed');

  const details = service.getRfqDetails(rfq.id);
  assert.equal(details.bids.length, BIDS_PER_WORKER * 2);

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
  assert.equal(limitEvents.length, BIDS_PER_WORKER * 2 - 3);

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

  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
