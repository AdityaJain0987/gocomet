import path from 'node:path';
import { fileURLToPath } from 'node:url';

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const config = {
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: process.env.DATABASE_URL,
  databaseSsl: process.env.DATABASE_SSL, // 'true', 'false' or unset (auto)
  closeCheckMs: Number(process.env.CLOSE_CHECK_INTERVAL_MS ?? 2000),
  staticDir: path.resolve(backendDir, process.env.FRONTEND_DIST ?? '../frontend/dist'),
};
