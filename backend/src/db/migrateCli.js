import { config } from '../config.js';
import { createPool } from './connection.js';
import { runMigrations } from './migrate.js';

const pool = createPool(config.databaseUrl, { ssl: config.databaseSsl });
try {
  const applied = await runMigrations(pool);
  console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date');
} finally {
  await pool.end();
}
