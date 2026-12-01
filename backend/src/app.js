import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { AppError } from './errors.js';

const STATUSES = ['UPCOMING', 'ACTIVE', 'CLOSED', 'FORCE_CLOSED'];

function parseId(value) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new AppError(400, 'BAD_ID', 'Invalid ID');
  return id;
}

export function createApp(service, { clock = () => Date.now(), staticDir = null, checkDb = async () => {} } = {}) {
  const app = express();
  app.use(express.json({ limit: '100kb' }));

  // Every API response carries the server time so the UI countdown can use the server clock.
  const send = (res, status, body) => res.status(status).json({ ...body, serverTime: clock() });

  const api = express.Router();

  api.get('/health', async (req, res) => {
    await checkDb();
    send(res, 200, { ok: true });
  });

  api.get('/dashboard', async (req, res) => {
    // Browser's getTimezoneOffset(): minutes behind UTC (India is -330).
    const tz = Number(req.query.tz ?? 0);
    if (!Number.isInteger(tz) || Math.abs(tz) > 840) throw new AppError(400, 'BAD_FILTER', 'Invalid time zone offset');
    send(res, 200, await service.getDashboard({ tzOffsetMinutes: -tz }));
  });

  api.get('/suppliers', async (req, res) => send(res, 200, { suppliers: await service.listSuppliers() }));

  api.post('/suppliers', async (req, res) => send(res, 201, { supplier: await service.createSupplier(req.body) }));

  api.get('/rfqs', async (req, res) => {
    const { status, search, type } = req.query;
    if (status && !STATUSES.includes(status)) throw new AppError(400, 'BAD_FILTER', 'Unknown status filter');
    if (type && !['british', 'standard', 'all'].includes(type)) throw new AppError(400, 'BAD_FILTER', 'Unknown type filter');
    send(res, 200, { rfqs: await service.listRfqs({ status, search: search?.trim() || undefined, type }) });
  });

  api.post('/rfqs', async (req, res) => send(res, 201, { rfq: await service.createRfq(req.body) }));

  api.get('/rfqs/:id', async (req, res) => send(res, 200, await service.getRfqDetails(parseId(req.params.id))));

  api.post('/rfqs/:id/bids', async (req, res) => {
    const result = await service.submitBid(parseId(req.params.id), req.body);
    send(res, result.duplicate ? 200 : 201, result);
  });

  api.use((req, res) => send(res, 404, { error: { code: 'NOT_FOUND', message: 'API route not found' } }));

  app.use('/api', api);

  // In production the backend also serves the built frontend.
  if (staticDir && fs.existsSync(staticDir)) {
    app.use(express.static(staticDir));
    app.get(/^(?!\/api).*/, (req, res) => res.sendFile(path.join(staticDir, 'index.html')));
  }

  // Express 5 passes errors from sync and async handlers here.
  app.use((err, req, res, next) => {
    if (err instanceof AppError) {
      return send(res, err.status, { error: { code: err.code, message: err.message, fields: err.fieldErrors } });
    }
    if (err.type === 'entity.parse.failed') {
      return send(res, 400, { error: { code: 'BAD_JSON', message: 'Request body is not valid JSON' } });
    }
    // PostgreSQL error codes that can reach here in a race or with bad data.
    if (err.code === '23505') {
      return send(res, 409, { error: { code: 'DUPLICATE', message: 'This value is already used. Please try again.' } });
    }
    if (err.code === '40P01' || err.code === '40001') {
      return send(res, 503, { error: { code: 'RETRY', message: 'The server was busy with another bid. Please try again.' } });
    }
    console.error(err);
    send(res, 500, { error: { code: 'SERVER_ERROR', message: 'Something went wrong on the server' } });
  });

  return app;
}
