import pg from 'pg';

// pg returns BIGINT, COUNT(*) and NUMERIC as strings by default. Our values fit
// safely in a JS number (ms timestamps, counts, cents), so parse them as numbers.
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (v) => Number(v));
// Keep DATE as a plain 'YYYY-MM-DD' string so time zones never shift it.
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v);

// Hosted databases (Render external URL, Supabase, Neon) need SSL.
// Local and Render internal URLs (host without a dot) do not.
function sslSetting(connectionString, override) {
  if (override === 'true') return { rejectUnauthorized: false };
  if (override === 'false') return false;
  const host = new URL(connectionString).hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1' || !host.includes('.');
  return isLocal ? false : { rejectUnauthorized: false };
}

export function createPool(connectionString, { ssl, max = 10, allowExitOnIdle = false } = {}) {
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set. Add it to backend/.env (see .env.example).');
  }
  // We set SSL ourselves, so drop sslmode from the URL to stop it overriding our setting.
  const url = new URL(connectionString);
  url.searchParams.delete('sslmode');
  return new pg.Pool({
    connectionString: url.toString(),
    ssl: sslSetting(connectionString, ssl),
    max,
    allowExitOnIdle,
  });
}

// Runs fn(client) inside a transaction on one pooled connection.
export async function withTransaction(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
