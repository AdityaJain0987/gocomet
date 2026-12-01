// Used by concurrency.test.js. Opens its own connection and places bids as fast as it can.
import { parentPort, workerData } from 'node:worker_threads';
import { openDatabase } from '../src/db/connection.js';
import { createAuctionService } from '../src/services/auctionService.js';

const { dbPath, rfqId, supplierId, startPrice, count } = workerData;
const db = openDatabase(dbPath);
const service = createAuctionService(db);
const errors = [];

for (let i = 0; i < count; i++) {
  try {
    service.submitBid(rfqId, {
      supplierId,
      carrierName: 'Test Airline Cargo',
      freightCharges: startPrice - i * 10,
      originCharges: 0,
      destinationCharges: 0,
      transitDays: 2,
      quoteValidUntil: '2027-01-31',
    });
  } catch (err) {
    errors.push(err.message);
  }
}

db.close();
parentPort.postMessage({ errors });
