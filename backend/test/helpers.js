import { openDatabase } from '../src/db/connection.js';
import { createAuctionService } from '../src/services/auctionService.js';

export const MIN = 60 * 1000;
export const T0 = Date.parse('2026-12-01T12:00:00Z'); // planned close time used in most tests
export const iso = (ms) => new Date(ms).toISOString();

// In-memory database plus a service whose clock we control.
export function setup() {
  const db = openDatabase(':memory:');
  const clock = { now: T0 - 120 * MIN };
  const service = createAuctionService(db, { clock: () => clock.now });
  const suppliers = ['Alpha Freight', 'Bravo Cargo', 'Charlie Logistics', 'Delta Air Forwarding'].map((name, i) =>
    service.createSupplier({ name, code: `S${i + 1}` })
  );
  return { db, clock, service, suppliers };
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
