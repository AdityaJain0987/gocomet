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

export function createApp(service, { clock = () => Date.now(), staticDir = null } = {}) {
  const app = express();
  app.use(express.json({ limit: '100kb' }));

  // Every API response carries the server time so the UI countdown can use the server clock.
  const send = (res, status, body) => res.status(status).json({ ...body, serverTime: clock() });

  const api = express.Router();

  api.get('/health', (req, res) => send(res, 200, { ok: true }));

  api.get('/dashboard', (req, res) => send(res, 200, service.getDashboard()));

  api.get('/suppliers', (req, res) => send(res, 200, { suppliers: service.listSuppliers() }));

  api.post('/suppliers', (req, res) => send(res, 201, { supplier: service.createSupplier(req.body) }));

  api.get('/rfqs', (req, res) => {
    const { status, search, type } = req.query;
    if (status && !STATUSES.includes(status)) throw new AppError(400, 'BAD_FILTER', 'Unknown status filter');
    if (type && !['british', 'standard', 'all'].includes(type)) throw new AppError(400, 'BAD_FILTER', 'Unknown type filter');
    send(res, 200, { rfqs: service.listRfqs({ status, search: search?.trim() || undefined, type }) });
  });

  api.post('/rfqs', (req, res) => send(res, 201, { rfq: service.createRfq(req.body) }));

  api.get('/rfqs/:id', (req, res) => send(res, 200, service.getRfqDetails(parseId(req.params.id))));

  api.post('/rfqs/:id/bids', (req, res) => {
    const result = service.submitBid(parseId(req.params.id), req.body);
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
    console.error(err);
    send(res, 500, { error: { code: 'SERVER_ERROR', message: 'Something went wrong on the server' } });
  });

  return app;
}
