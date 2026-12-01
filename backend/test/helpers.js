import pg from 'pg';
import { createPool } from '../src/db/connection.js';
import { createAuctionService } from '../src/services/auctionService.js';

export const MIN = 60 * 1000;
export const T0 = Date.parse('2026-12-01T12:00:00Z'); // planned close time used in most tests
export const iso = (ms) => new Date(ms).toISOString();

const openPools = [];
let dbCounter = 0;

// A fresh, migrated database for one test.
export async function createTestDatabase() {
  const adminUrl = process.env.RFQ_TEST_ADMIN_URL;
  if (!adminUrl) throw new Error('Run tests with "npm test" so the test database is set up');
  const name = `rfq_test_${process.pid}_${++dbCounter}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name} TEMPLATE ${process.env.RFQ_TEST_TEMPLATE}`);
  await admin.end();
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  return url.toString();
}

export function openPool(url, max = 4) {
  const pool = createPool(url, { ssl: 'false', max, allowExitOnIdle: true });
  openPools.push(pool);
  return pool;
}

export async function closeAllPools() {
  await Promise.all(openPools.splice(0).map((p) => p.end().catch(() => {})));
}

// Fresh database plus a service whose clock we control.
export async function setup() {
  const url = await createTestDatabase();
  const pool = openPool(url);
  const clock = { now: T0 - 120 * MIN };
  const service = createAuctionService(pool, { clock: () => clock.now });
  const suppliers = [];
  for (const [i, name] of ['Alpha Freight', 'Bravo Cargo', 'Charlie Logistics', 'Delta Air Forwarding'].entries()) {
    suppliers.push(await service.createSupplier({ name, code: `S${i + 1}` }));
  }
  return { url, pool, clock, service, suppliers };
}

export function createAuction(ctx, overrides = {}) {
  const { clock, service, suppliers } = ctx;
  clock.now = T0 - 120 * MIN;
  return service.createRfq({
    name: 'Test shipment',
    origin: 'Mumbai (BOM)',
    destination: 'Frankfurt (FRA)',
    pickupDate: '2026-12-05',
    bidStartAt: iso(T0 - 60 * MIN),
    bidCloseAt: iso(T0),
    forcedCloseAt: iso(T0 + 30 * MIN),
    triggerWindowMinutes: 10,
    extensionMinutes: 5,
    triggerType: 'BID_RECEIVED',
    supplierIds: suppliers.map((s) => s.id),
    ...overrides,
  });
}

// Places a bid at a given time. total is split into freight/origin/destination.
export function bidAt(ctx, rfqId, time, supplier, total, extra = {}) {
  ctx.clock.now = time;
  return ctx.service.submitBid(rfqId, {
    supplierId: supplier.id,
    carrierName: 'Test Airline Cargo',
    freightCharges: total - 300,
    originCharges: 100,
    destinationCharges: 200,
    transitDays: 2,
    quoteValidUntil: '2026-12-31',
    ...extra,
  });
}
