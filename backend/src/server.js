import { config } from './config.js';
import { createPool } from './db/connection.js';
import { runMigrations } from './db/migrate.js';
import { createAuctionService } from './services/auctionService.js';
import { createApp } from './app.js';

const pool = createPool(config.databaseUrl, { ssl: config.databaseSsl });
pool.on('error', (err) => console.error('Idle database connection error:', err.message));

await runMigrations(pool);
const service = createAuctionService(pool);
const app = createApp(service, {
  staticDir: config.staticDir,
  checkDb: () => pool.query('SELECT 1'),
});

// Writes the "auction closed" log entry soon after an auction ends, even if nobody opens it.
let closing = false;
const closeTimer = setInterval(async () => {
  if (closing) return;
  closing = true;
  try {
    await service.closeFinishedAuctions();
  } catch (err) {
    console.error('Close check failed:', err.message);
  } finally {
    closing = false;
  }
}, config.closeCheckMs);

const server = app.listen(config.port, () => {
  console.log(`API running on http://localhost:${config.port}`);
});

function shutdown() {
  clearInterval(closeTimer);
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
