// Starts a local PostgreSQL server for development, no install needed.
// Data is kept in backend/data/pg between runs. Stop it with Ctrl+C.
//
//   npm run db:local
//   DATABASE_URL=postgres://postgres:postgres@localhost:5433/rfq
import EmbeddedPostgres from 'embedded-postgres';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(backendDir, 'data', 'pg');
const port = Number(process.env.LOCAL_PG_PORT ?? 5433);
const firstRun = !fs.existsSync(path.join(dataDir, 'PG_VERSION'));

const server = new EmbeddedPostgres({
  databaseDir: dataDir,
  port,
  user: 'postgres',
  password: 'postgres',
  persistent: true,
  onLog: () => {},
});

if (firstRun) await server.initialise();
await server.start();

const admin = new pg.Client({ connectionString: `postgres://postgres:postgres@localhost:${port}/postgres` });
await admin.connect();
const exists = await admin.query("SELECT 1 FROM pg_database WHERE datname = 'rfq'");
if (exists.rowCount === 0) await admin.query('CREATE DATABASE rfq');
await admin.end();

console.log(`Local PostgreSQL running: postgres://postgres:postgres@localhost:${port}/rfq`);
console.log('Press Ctrl+C to stop.');

async function stop() {
  await server.stop();
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
