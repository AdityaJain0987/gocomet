import { config } from './config.js';
import { openDatabase } from './db/connection.js';
import { createAuctionService } from './services/auctionService.js';
import { createApp } from './app.js';

const db = openDatabase(config.dbPath);
const service = createAuctionService(db);
const app = createApp(service, { staticDir: config.staticDir });

// Writes the "auction closed" log entry soon after an auction ends, even if nobody opens it.
const closeTimer = setInterval(() => {
  try {
    service.closeFinishedAuctions();
  } catch (err) {
    console.error('Close check failed:', err.message);
  }
}, config.closeCheckMs);

const server = app.listen(config.port, () => {
  console.log(`API running on http://localhost:${config.port} (database: ${config.dbPath})`);
});

function shutdown() {
  clearInterval(closeTimer);
  server.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
