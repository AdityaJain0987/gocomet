// Small wrapper around fetch for the backend API.

let serverOffset = 0; // server time minus browser time, in ms

export function serverNow() {
  return Date.now() + serverOffset;
}

export class ApiError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields ?? {};
  }
}

async function request(method, path, body) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Cannot reach the server. Check that the backend is running.');
  }

  const data = await res.json().catch(() => null);
  if (data?.serverTime) serverOffset = data.serverTime - Date.now();
  if (!res.ok) {
    const err = data?.error;
    throw new ApiError(res.status, err?.code ?? 'ERROR', err?.message ?? `Request failed (${res.status})`, err?.fields);
  }
  return data;
}

export const api = {
  dashboard: () => request('GET', `/dashboard?tz=${new Date().getTimezoneOffset()}`),
  suppliers: () => request('GET', '/suppliers'),
  createSupplier: (body) => request('POST', '/suppliers', body),
  rfqs: (params = {}) => {
    const query = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
    return request('GET', `/rfqs${query ? `?${query}` : ''}`);
  },
  rfq: (id) => request('GET', `/rfqs/${id}`),
  createRfq: (body) => request('POST', '/rfqs', body),
  placeBid: (rfqId, body) => request('POST', `/rfqs/${rfqId}/bids`, body),
};
