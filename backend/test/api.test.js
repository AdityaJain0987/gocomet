import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createAuctionService } from '../src/services/auctionService.js';
import { createApp } from '../src/app.js';
import { createTestDatabase, openPool } from './helpers.js';

const MIN = 60 * 1000;
let server;
let baseUrl;
const clock = { now: Date.parse('2026-12-01T11:00:00Z') };

before(async () => {
  const pool = openPool(await createTestDatabase());
  const service = createAuctionService(pool, { clock: () => clock.now });
  server = createApp(service, { clock: () => clock.now, checkDb: () => pool.query('SELECT 1') }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;
});

after(() => server.close());

async function call(method, path, body) {
  const res = await fetch(baseUrl + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

test('full flow over HTTP: suppliers, RFQ, bids, extension, close', async () => {
  const ids = [];
  for (const [name, code] of [['Alpha Freight', 'ALPHA'], ['Bravo Cargo', 'BRAVO'], ['Charlie Logistics', 'CHAR']]) {
    const res = await call('POST', '/suppliers', { name, code });
    assert.equal(res.status, 201);
    ids.push(res.body.supplier.id);
  }
  const dup = await call('POST', '/suppliers', { name: 'Other', code: 'alpha' });
  assert.equal(dup.status, 409);

  const close = clock.now + 60 * MIN;
  const created = await call('POST', '/rfqs', {
    name: 'API test RFQ',
    referenceId: 'api-001',
    origin: 'Delhi (DEL)',
    destination: 'Singapore (SIN)',
    pickupDate: '2026-12-04',
    bidStartAt: new Date(clock.now).toISOString(),
    bidCloseAt: new Date(close).toISOString(),
    forcedCloseAt: new Date(close + 15 * MIN).toISOString(),
    triggerWindowMinutes: 10,
    extensionMinutes: 10,
    triggerType: 'L1_CHANGE',
    supplierIds: ids,
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.rfq.referenceId, 'API-001');
  const rfqId = created.body.rfq.id;

  const bid = (supplierId, freight) => call('POST', `/rfqs/${rfqId}/bids`, {
    supplierId, carrierName: 'Emirates SkyCargo', freightCharges: freight, originCharges: 150.5,
    destinationCharges: 200, transitDays: 2, quoteValidUntil: '2026-12-20',
  });

  clock.now = close - 30 * MIN;
  assert.equal((await bid(ids[0], 3000)).status, 201);
  assert.equal((await bid(ids[1], 3100)).status, 201);

  clock.now = close - 2 * MIN;
  const takeover = await bid(ids[1], 2900);
  assert.equal(takeover.status, 201);
  assert.equal(takeover.body.rank, 1);
  assert.equal(takeover.body.extension.newCloseAt, close + 10 * MIN);

  const list = await call('GET', '/rfqs?status=ACTIVE');
  assert.equal(list.body.rfqs.length, 1);
  assert.equal(list.body.rfqs[0].lowestBid, 325050, 'stored in cents: 2900 + 150.50 + 200');
  assert.equal(list.body.rfqs[0].l1Supplier, 'Bravo Cargo');
  assert.ok(list.body.serverTime);

  const details = await call('GET', `/rfqs/${rfqId}`);
  assert.equal(details.status, 200);
  assert.deepEqual(details.body.ranking.map((r) => r.rank), [1, 2]);
  assert.ok(details.body.activity.some((a) => a.eventType === 'TIME_EXTENDED' && a.extension.reason.includes('L1 changed')));

  clock.now = close + 10 * MIN;
  const late = await bid(ids[2], 1000);
  assert.equal(late.status, 409);
  assert.equal(late.body.error.code, 'AUCTION_CLOSED');

  const closedList = await call('GET', '/rfqs?status=CLOSED');
  assert.equal(closedList.body.rfqs.length, 1);

  const dashboard = await call('GET', '/dashboard');
  assert.equal(dashboard.status, 200);
  assert.equal(dashboard.body.results.british.rfqCount, 1);
  assert.equal(dashboard.body.bidsByHour.length, 24);
  assert.equal(dashboard.body.bidsByHour.reduce((sum, h) => sum + h.count, 0), 3, 'all 3 bids fall in the last 24 h');
  assert.equal(dashboard.body.statusCounts.CLOSED, 1);
  assert.equal(dashboard.body.counts.participationPercent, 67, '2 of 3 invited suppliers bid');
});

test('health check reaches the database', async () => {
  const res = await call('GET', '/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
});

test('API returns clear errors for bad input', async () => {
  const bad = await call('POST', '/rfqs', { name: '' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'VALIDATION_ERROR');
  assert.ok(bad.body.error.fields.name);
  assert.ok(bad.body.error.fields.bidStartAt);

  assert.equal((await call('POST', '/rfqs', '{not json')).status, 400);
  assert.equal((await call('GET', '/rfqs/99999')).status, 404);
  assert.equal((await call('GET', '/rfqs/abc')).status, 400);
  assert.equal((await call('GET', '/rfqs?status=OPEN')).status, 400);
  assert.equal((await call('GET', '/nothing-here')).status, 404);
});
