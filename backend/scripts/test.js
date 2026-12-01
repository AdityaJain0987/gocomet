// Test runner wrapper: npm test
//
// 1. Uses TEST_DATABASE_URL if set (for example a PostgreSQL service in CI),
//    otherwise starts a throwaway local PostgreSQL server.
// 2. Creates a migrated template database once. Each test then makes its own
//    copy (CREATE DATABASE ... TEMPLATE), so tests never share data.
// 3. Runs `node --test` and stops the database afterwards.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { createPool } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';

const TEMPLATE_DB = 'rfq_test_template';
let server = null;
let tempDir = null;
let adminUrl = process.env.TEST_DATABASE_URL;

async function stopServer() {
  if (server) await server.stop().catch(() => {});
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
}

let exitCode = 1;
try {
  if (!adminUrl) {
    const { default: EmbeddedPostgres } = await import('embedded-postgres');
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rfq-pg-test-'));
    const port = 55000 + Math.floor(Math.random() * 5000);
    server = new EmbeddedPostgres({
      databaseDir: tempDir, port, user: 'postgres', password: 'postgres', persistent: false, onLog: () => {},
    });
    await server.initialise();
    await server.start();
    adminUrl = `postgres://postgres:postgres@localhost:${port}/postgres`;
  }

  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${TEMPLATE_DB}`);
  await admin.query(`CREATE DATABASE ${TEMPLATE_DB}`);
  await admin.end();

  const templateUrl = new URL(adminUrl);
  templateUrl.pathname = `/${TEMPLATE_DB}`;
  const pool = createPool(templateUrl.toString(), { ssl: 'false' });
  await runMigrations(pool);
  await pool.end();

  const extraArgs = process.argv.slice(2);
  const result = spawnSync(process.execPath, ['--test', ...(extraArgs.length ? extraArgs : ['test/**/*.test.js'])], {
    stdio: 'inherit',
    env: { ...process.env, RFQ_TEST_ADMIN_URL: adminUrl, RFQ_TEST_TEMPLATE: TEMPLATE_DB },
  });
  exitCode = result.status ?? 1;
} catch (err) {
  console.error(err);
} finally {
  await stopServer();
}
process.exit(exitCode);
