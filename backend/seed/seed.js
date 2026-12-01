// Loads the sample data. Usage:
//   npm run seed         -> only runs on an empty database
//   npm run seed:reset   -> clears all data first, then loads the sample data
import { config } from '../src/config.js';
import { openDatabase } from '../src/db/connection.js';
import { createAuctionService } from '../src/services/auctionService.js';
import { buildScenarios, suppliers } from './sampleData.js';

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const reset = process.argv.includes('--reset');

const db = openDatabase(config.dbPath);
const hasData = db.prepare('SELECT COUNT(*) AS n FROM rfqs').get().n > 0
  || db.prepare('SELECT COUNT(*) AS n FROM suppliers').get().n > 0;

if (hasData && !reset) {
  console.log('Database already has data. Run "npm run seed:reset" to clear it and load the sample data.');
  process.exit(0);
}

if (reset) {
  db.exec(`
    DELETE FROM activity_log;
    DELETE FROM auction_extensions;
    DELETE FROM bids;
    DELETE FROM rfq_suppliers;
    DELETE FROM rfqs;
    DELETE FROM suppliers;
    DELETE FROM sqlite_sequence;
  `);
}

const realNow = Date.now();
let fakeNow = realNow;
const service = createAuctionService(db, { clock: () => fakeNow });
const iso = (ms) => new Date(ms).toISOString();
const dateOnly = (ms) => iso(ms).slice(0, 10);

fakeNow = realNow - 30 * DAY;
const supplierIds = {};
for (const s of suppliers) {
  supplierIds[s.code] = service.createSupplier(s).id;
}

for (const { anchor, rfq, bids } of buildScenarios(realNow)) {
  const startAt = anchor + rfq.startMin * MIN;
  fakeNow = Math.min(startAt - 60 * MIN, realNow - 5 * MIN);

  const created = service.createRfq({
    referenceId: rfq.referenceId,
    name: rfq.name,
    origin: rfq.origin,
    destination: rfq.destination,
    cargoDetails: rfq.cargoDetails,
    currency: rfq.currency,
    pickupDate: dateOnly(anchor + rfq.pickupDays * DAY),
    isBritishAuction: rfq.isBritishAuction,
    bidStartAt: iso(startAt),
    bidCloseAt: iso(anchor),
    forcedCloseAt: rfq.isBritishAuction ? iso(anchor + rfq.forcedMin * MIN) : undefined,
    triggerWindowMinutes: rfq.triggerWindowMinutes,
    extensionMinutes: rfq.extensionMinutes,
    triggerType: rfq.triggerType,
    supplierIds: rfq.invite.map((code) => supplierIds[code]),
  });

  for (const [minute, code, carrierName, freight, origin, destination, transitDays, notes] of bids) {
    fakeNow = anchor + minute * MIN;
    if (fakeNow > realNow) throw new Error(`${rfq.referenceId}: bid at ${minute} min is in the future`);
    const result = service.submitBid(created.id, {
      supplierId: supplierIds[code],
      carrierName,
      freightCharges: freight,
      originCharges: origin,
      destinationCharges: destination,
      transitDays,
      quoteValidUntil: dateOnly(anchor + 14 * DAY),
      notes,
    });
    const ext = result.extension ? `  -> extended to ${iso(result.extension.newCloseAt)}` : '';
    const limit = result.limitReached ? '  -> trigger met, already at forced close' : '';
    console.log(`${rfq.referenceId}  ${code.padEnd(6)} L${result.rank}${ext}${limit}`);
  }
}

fakeNow = realNow;
const closed = service.closeFinishedAuctions();

console.log('');
for (const r of service.listRfqs({ type: 'all' })) {
  console.log(`${r.referenceId}  ${r.status.padEnd(12)} bids=${String(r.bidCount).padEnd(3)} extensions=${r.extensionCount}`);
}
console.log(`\nLoaded ${suppliers.length} suppliers and ${service.listRfqs({ type: 'all' }).length} RFQs. Recorded ${closed} closed auctions.`);
db.close();
