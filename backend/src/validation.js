import { validationError } from './errors.js';
import { TRIGGER_TYPES } from './services/auctionRules.js';

const MAX_AMOUNT = 100_000_000; // per charge, in currency units
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const REFERENCE_RE = /^[A-Z0-9][A-Z0-9-]{2,29}$/;
const CODE_RE = /^[A-Z0-9]{2,12}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const CURRENCIES = ['USD', 'EUR', 'INR', 'AED', 'SGD'];

// Small helper that collects one error message per field.
class Checker {
  constructor(input) {
    this.input = input ?? {};
    this.errors = {};
    this.values = {};
  }

  fail(field, message) {
    if (!this.errors[field]) this.errors[field] = message;
  }

  text(field, label, { required = true, max = 200 } = {}) {
    const raw = this.input[field];
    const value = typeof raw === 'string' ? raw.trim() : raw == null ? '' : String(raw).trim();
    if (!value) {
      if (required) this.fail(field, `${label} is required`);
      this.values[field] = null;
    } else if (value.length > max) {
      this.fail(field, `${label} must be at most ${max} characters`);
    } else {
      this.values[field] = value;
    }
    return this.values[field];
  }

  dateTime(field, label) {
    const raw = this.input[field];
    const ms = typeof raw === 'string' && raw ? Date.parse(raw) : NaN;
    if (Number.isNaN(ms)) {
      this.fail(field, `${label} must be a valid date and time`);
      return null;
    }
    this.values[field] = ms;
    return ms;
  }

  date(field, label) {
    const raw = this.input[field];
    if (typeof raw !== 'string' || !DATE_RE.test(raw) || Number.isNaN(Date.parse(`${raw}T00:00:00Z`))) {
      this.fail(field, `${label} must be a valid date (YYYY-MM-DD)`);
      return null;
    }
    this.values[field] = raw;
    return raw;
  }

  integer(field, label, min, max) {
    const raw = this.input[field];
    const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) {
      this.fail(field, `${label} must be a whole number from ${min} to ${max}`);
      return null;
    }
    this.values[field] = n;
    return n;
  }

  // Money comes in as currency units (e.g. 1250.50) and is stored as cents.
  money(field, label) {
    const raw = this.input[field];
    const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) {
      this.fail(field, `${label} must be a number of 0 or more`);
      return null;
    }
    if (n > MAX_AMOUNT) {
      this.fail(field, `${label} is too large`);
      return null;
    }
    const cents = Math.round(n * 100);
    if (Math.abs(cents - n * 100) > 1e-6) {
      this.fail(field, `${label} can have at most 2 decimal places`);
      return null;
    }
    this.values[field] = cents;
    return cents;
  }

  oneOf(field, label, options, fallback = undefined) {
    const raw = this.input[field] ?? fallback;
    if (!options.includes(raw)) {
      this.fail(field, `${label} must be one of: ${options.join(', ')}`);
      return null;
    }
    this.values[field] = raw;
    return raw;
  }

  done() {
    if (Object.keys(this.errors).length > 0) throw validationError(this.errors);
    return this.values;
  }
}

const todayUtc = (now) => new Date(now).toISOString().slice(0, 10);

export function validateSupplier(input) {
  const c = new Checker(input);
  c.text('name', 'Supplier name', { max: 100 });
  const code = c.text('code', 'Supplier code', { max: 12 });
  if (code) {
    c.values.code = code.toUpperCase();
    if (!CODE_RE.test(c.values.code)) c.fail('code', 'Supplier code must be 2-12 letters or digits');
  }
  const email = c.text('contactEmail', 'Contact email', { required: false, max: 120 });
  if (email && !EMAIL_RE.test(email)) c.fail('contactEmail', 'Contact email is not valid');
  return c.done();
}

export function validateRfq(input, now) {
  const c = new Checker(input);
  const isBritish = input?.isBritishAuction !== false;
  c.values.isBritishAuction = isBritish;

  c.text('name', 'RFQ name', { max: 120 });
  const ref = c.text('referenceId', 'Reference ID', { required: false, max: 30 });
  if (ref) {
    c.values.referenceId = ref.toUpperCase();
    if (!REFERENCE_RE.test(c.values.referenceId)) {
      c.fail('referenceId', 'Reference ID can only use letters, digits and dashes (3-30 characters)');
    }
  }
  c.text('origin', 'Origin', { max: 80 });
  c.text('destination', 'Destination', { max: 80 });
  c.text('cargoDetails', 'Cargo details', { required: false, max: 500 });
  c.oneOf('currency', 'Currency', CURRENCIES, 'USD');
  const pickup = c.date('pickupDate', 'Pickup / service date');

  const start = c.dateTime('bidStartAt', 'Bid start time');
  const close = c.dateTime('bidCloseAt', 'Bid close time');

  if (start != null && close != null && close <= start) {
    c.fail('bidCloseAt', 'Bid close time must be after the bid start time');
  }
  if (close != null && close <= now) {
    c.fail('bidCloseAt', 'Bid close time must be in the future');
  }
  if (pickup && close != null && pickup < todayUtc(close - 24 * 60 * 60 * 1000)) {
    c.fail('pickupDate', 'Pickup date cannot be before the bid close date');
  }

  if (isBritish) {
    const forced = c.dateTime('forcedCloseAt', 'Forced bid close time');
    if (forced != null && close != null && forced <= close) {
      c.fail('forcedCloseAt', 'Forced bid close time must be later than the bid close time');
    }
    c.integer('triggerWindowMinutes', 'Trigger window (X)', 1, 240);
    c.integer('extensionMinutes', 'Extension duration (Y)', 1, 240);
    c.oneOf('triggerType', 'Extension trigger', TRIGGER_TYPES);
  } else {
    c.values.forcedCloseAt = close;
    c.values.triggerWindowMinutes = null;
    c.values.extensionMinutes = null;
    c.values.triggerType = null;
  }

  const supplierIds = input?.supplierIds;
  if (!Array.isArray(supplierIds) || supplierIds.some((id) => !Number.isInteger(id) || id <= 0)) {
    c.fail('supplierIds', 'Pick the suppliers to invite');
  } else if (new Set(supplierIds).size < 2) {
    c.fail('supplierIds', 'Invite at least 2 suppliers so they can compete');
  } else {
    c.values.supplierIds = [...new Set(supplierIds)];
  }

  return c.done();
}

export function validateBid(input, now) {
  const c = new Checker(input);
  const supplierId = input?.supplierId;
  if (!Number.isInteger(supplierId) || supplierId <= 0) c.fail('supplierId', 'Supplier is required');
  else c.values.supplierId = supplierId;

  c.text('carrierName', 'Carrier name', { max: 80 });
  const freight = c.money('freightCharges', 'Freight charges');
  const origin = c.money('originCharges', 'Origin charges');
  const destination = c.money('destinationCharges', 'Destination charges');
  if (freight != null && origin != null && destination != null) {
    c.values.totalAmount = freight + origin + destination;
    if (c.values.totalAmount <= 0) c.fail('freightCharges', 'Total quote must be more than 0');
  }
  c.integer('transitDays', 'Transit time', 1, 120);
  const validity = c.date('quoteValidUntil', 'Quote validity');
  if (validity && validity < todayUtc(now)) c.fail('quoteValidUntil', 'Quote validity cannot be in the past');
  c.text('notes', 'Notes', { required: false, max: 300 });
  c.text('clientBidId', 'Client bid ID', { required: false, max: 64 });
  return c.done();
}
