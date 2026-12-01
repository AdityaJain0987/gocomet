import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { TRIGGER_OPTIONS, smartTime } from '../lib/format.js';
import { ErrorBox, Loading } from '../components/common.jsx';

const MIN = 60000;
const CURRENCIES = ['USD', 'EUR', 'INR', 'AED', 'SGD'];

// "YYYY-MM-DDTHH:mm" in local time, for <input type="datetime-local">.
function toLocalInput(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function defaultForm() {
  const start = Math.ceil(Date.now() / (5 * MIN)) * 5 * MIN;
  const close = start + 60 * MIN;
  const pickup = new Date(close + 2 * 24 * 60 * MIN);
  return {
    name: '',
    referenceId: '',
    origin: '',
    destination: '',
    cargoDetails: '',
    currency: 'USD',
    pickupDate: toLocalInput(pickup.getTime()).slice(0, 10),
    bidStartAt: toLocalInput(start),
    bidCloseAt: toLocalInput(close),
    forcedCloseAt: toLocalInput(close + 30 * MIN),
    isBritishAuction: true,
    triggerWindowMinutes: '10',
    extensionMinutes: '5',
    triggerType: 'L1_CHANGE',
    supplierIds: [],
  };
}

const parseLocal = (value) => (value ? new Date(value).getTime() : NaN);

export default function CreateRfq() {
  const navigate = useNavigate();
  const [form, setForm] = useState(defaultForm);
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [suppliers, setSuppliers] = useState(null);
  const [supplierError, setSupplierError] = useState(null);

  function loadSuppliers() {
    setSupplierError(null);
    api.suppliers().then((d) => setSuppliers(d.suppliers)).catch(setSupplierError);
  }
  useEffect(loadSuppliers, []);

  function setField(name, value) {
    setForm((f) => ({ ...f, [name]: value }));
    setErrors((e) => ({ ...e, [name]: undefined }));
  }

  function toggleSupplier(id) {
    const ids = form.supplierIds.includes(id) ? form.supplierIds.filter((x) => x !== id) : [...form.supplierIds, id];
    setField('supplierIds', ids);
  }

  const start = parseLocal(form.bidStartAt);
  const close = parseLocal(form.bidCloseAt);
  const forced = parseLocal(form.forcedCloseAt);
  const x = Number(form.triggerWindowMinutes);
  const y = Number(form.extensionMinutes);

  function validate() {
    const e = {};
    if (!form.name.trim()) e.name = 'Enter a name for this RFQ';
    if (form.referenceId && !/^[A-Za-z0-9][A-Za-z0-9-]{2,29}$/.test(form.referenceId.trim())) {
      e.referenceId = 'Use 3-30 letters, digits or dashes';
    }
    if (!form.origin.trim()) e.origin = 'Enter the origin';
    if (!form.destination.trim()) e.destination = 'Enter the destination';
    if (!form.pickupDate) e.pickupDate = 'Pick a date';
    if (Number.isNaN(start)) e.bidStartAt = 'Pick a start time';
    if (Number.isNaN(close)) e.bidCloseAt = 'Pick a close time';
    else if (close <= Date.now()) e.bidCloseAt = 'Close time must be in the future';
    else if (!Number.isNaN(start) && close <= start) e.bidCloseAt = 'Close time must be after the start time';
    if (form.pickupDate && !e.bidCloseAt && form.pickupDate < form.bidCloseAt.slice(0, 10)) {
      e.pickupDate = 'Pickup cannot be before the bid close date';
    }
    if (form.isBritishAuction) {
      if (Number.isNaN(forced)) e.forcedCloseAt = 'Pick a forced close time';
      else if (!Number.isNaN(close) && forced <= close) e.forcedCloseAt = 'Must be later than the bid close time';
      if (!Number.isInteger(x) || x < 1 || x > 240) e.triggerWindowMinutes = '1 to 240 minutes';
      if (!Number.isInteger(y) || y < 1 || y > 240) e.extensionMinutes = '1 to 240 minutes';
    }
    if (form.supplierIds.length < 2) e.supplierIds = 'Invite at least 2 suppliers';
    return e;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setServerError(null);
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length > 0) {
      document.querySelector(`[name="${Object.keys(e)[0]}"]`)?.focus();
      return;
    }
    setSaving(true);
    try {
      const { rfq } = await api.createRfq({
        name: form.name,
        referenceId: form.referenceId || undefined,
        origin: form.origin,
        destination: form.destination,
        cargoDetails: form.cargoDetails,
        currency: form.currency,
        pickupDate: form.pickupDate,
        bidStartAt: new Date(start).toISOString(),
        bidCloseAt: new Date(close).toISOString(),
        isBritishAuction: form.isBritishAuction,
        ...(form.isBritishAuction && {
          forcedCloseAt: new Date(forced).toISOString(),
          triggerWindowMinutes: x,
          extensionMinutes: y,
          triggerType: form.triggerType,
        }),
        supplierIds: form.supplierIds,
      });
      navigate(`/auctions/${rfq.id}`);
    } catch (err) {
      setServerError(err);
      setErrors(err.fields ?? {});
      setSaving(false);
    }
  }

  const summaryReady = form.isBritishAuction && !Number.isNaN(close) && !Number.isNaN(forced) && forced > close && x > 0 && y > 0;

  return (
    <>
      <div className="crumbs">
        <Link to="/auctions">Auctions</Link> / New RFQ
      </div>
      <div className="page-head">
        <div>
          <h1>Create a new RFQ</h1>
          <p className="muted">Set the shipment details, the bidding times and who can bid.</p>
        </div>
      </div>

      <form className="create-form" onSubmit={handleSubmit} noValidate>
        <section className="panel form-section">
          <h2>Shipment</h2>
          <div className="form-grid">
            <Field label="RFQ name" error={errors.name} wide>
              <input name="name" value={form.name} onChange={(e) => setField('name', e.target.value)} placeholder="e.g. Pharma shipment, 1,200 kg" maxLength={120} />
            </Field>
            <Field label="Reference ID" hint="Leave empty to create one automatically" error={errors.referenceId}>
              <input name="referenceId" value={form.referenceId} onChange={(e) => setField('referenceId', e.target.value.toUpperCase())} placeholder="RFQ-2026-0042" maxLength={30} />
            </Field>
            <Field label="Currency" error={errors.currency}>
              <select name="currency" value={form.currency} onChange={(e) => setField('currency', e.target.value)}>
                {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
              </select>
            </Field>
            <Field label="Origin" error={errors.origin}>
              <input name="origin" value={form.origin} onChange={(e) => setField('origin', e.target.value)} placeholder="Mumbai (BOM)" maxLength={80} />
            </Field>
            <Field label="Destination" error={errors.destination}>
              <input name="destination" value={form.destination} onChange={(e) => setField('destination', e.target.value)} placeholder="Frankfurt (FRA)" maxLength={80} />
            </Field>
            <Field label="Pickup / service date" error={errors.pickupDate}>
              <input name="pickupDate" type="date" value={form.pickupDate} onChange={(e) => setField('pickupDate', e.target.value)} />
            </Field>
            <Field label="Cargo details (optional)" error={errors.cargoDetails} wide>
              <textarea name="cargoDetails" rows={2} value={form.cargoDetails} onChange={(e) => setField('cargoDetails', e.target.value)} placeholder="Weight, pieces, temperature range, special handling" maxLength={500} />
            </Field>
          </div>
        </section>

        <section className="panel form-section">
          <h2>Bidding times</h2>
          <div className="form-grid form-grid-3">
            <Field label="Bid start" error={errors.bidStartAt}>
              <input name="bidStartAt" type="datetime-local" value={form.bidStartAt} onChange={(e) => setField('bidStartAt', e.target.value)} />
            </Field>
            <Field label="Bid close" error={errors.bidCloseAt}>
              <input name="bidCloseAt" type="datetime-local" value={form.bidCloseAt} onChange={(e) => setField('bidCloseAt', e.target.value)} />
            </Field>
            {form.isBritishAuction && (
              <Field label="Forced bid close" hint="The auction can never run past this time" error={errors.forcedCloseAt}>
                <input name="forcedCloseAt" type="datetime-local" value={form.forcedCloseAt} onChange={(e) => setField('forcedCloseAt', e.target.value)} />
              </Field>
            )}
          </div>
        </section>

        <section className="panel form-section">
          <div className="section-toggle">
            <h2>British auction</h2>
            <label className="switch">
              <input type="checkbox" checked={form.isBritishAuction} onChange={(e) => setField('isBritishAuction', e.target.checked)} />
              <span>{form.isBritishAuction ? 'On' : 'Off'}</span>
            </label>
          </div>

          {form.isBritishAuction ? (
            <>
              <div className="form-grid">
                <Field label="Trigger window (X minutes)" hint="How close to the end we watch for bids" error={errors.triggerWindowMinutes}>
                  <input name="triggerWindowMinutes" type="number" min="1" max="240" value={form.triggerWindowMinutes} onChange={(e) => setField('triggerWindowMinutes', e.target.value)} />
                </Field>
                <Field label="Extension (Y minutes)" hint="Time added each time the trigger fires" error={errors.extensionMinutes}>
                  <input name="extensionMinutes" type="number" min="1" max="240" value={form.extensionMinutes} onChange={(e) => setField('extensionMinutes', e.target.value)} />
                </Field>
              </div>

              <fieldset className="choice-group">
                <legend>Extend the auction when</legend>
                {TRIGGER_OPTIONS.map((opt) => (
                  <label key={opt.value} className={`choice ${form.triggerType === opt.value ? 'selected' : ''}`}>
                    <input type="radio" name="triggerType" value={opt.value} checked={form.triggerType === opt.value} onChange={() => setField('triggerType', opt.value)} />
                    <span>
                      <strong>{opt.label}</strong>
                      <small>{opt.help}</small>
                    </span>
                  </label>
                ))}
              </fieldset>

              {summaryReady && (
                <p className="summary">
                  From <strong>{smartTime(close - x * MIN)}</strong> to the close time, a qualifying bid moves the close
                  time forward by <strong>{y} min</strong> (first time: {smartTime(close)} → {smartTime(Math.min(close + y * MIN, forced))}).
                  Bidding always stops by <strong>{smartTime(forced)}</strong>.
                </p>
              )}
            </>
          ) : (
            <p className="muted">This RFQ closes at the bid close time. It will not be extended.</p>
          )}
        </section>

        <section className="panel form-section">
          <div className="section-toggle">
            <h2>Invite suppliers</h2>
            {suppliers?.length > 0 && (
              <button
                type="button"
                className="btn btn-small"
                onClick={() => setField('supplierIds', form.supplierIds.length === suppliers.length ? [] : suppliers.map((s) => s.id))}
              >
                {form.supplierIds.length === suppliers.length ? 'Clear all' : 'Select all'}
              </button>
            )}
          </div>
          {supplierError ? (
            <ErrorBox error={supplierError} onRetry={loadSuppliers} />
          ) : !suppliers ? (
            <Loading text="Loading suppliers…" />
          ) : suppliers.length === 0 ? (
            <p className="muted">No suppliers yet. <Link to="/suppliers">Add suppliers</Link> first.</p>
          ) : (
            <div className="supplier-picks" name="supplierIds" tabIndex={-1}>
              {suppliers.map((s) => (
                <label key={s.id} className={`pick ${form.supplierIds.includes(s.id) ? 'selected' : ''}`}>
                  <input type="checkbox" checked={form.supplierIds.includes(s.id)} onChange={() => toggleSupplier(s.id)} />
                  <span>{s.name}</span>
                  <small className="muted">{s.code}</small>
                </label>
              ))}
            </div>
          )}
          {errors.supplierIds && <small className="field-error">{errors.supplierIds}</small>}
        </section>

        {serverError && <div className="alert alert-error" role="alert">{serverError.message}</div>}

        <div className="form-actions">
          <Link to="/auctions" className="btn">Cancel</Link>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Creating…' : 'Create RFQ'}
          </button>
        </div>
      </form>
    </>
  );
}

function Field({ label, hint, error, wide, children }) {
  return (
    <label className={`field ${wide ? 'field-wide' : ''} ${error ? 'has-error' : ''}`}>
      <span>{label}</span>
      {children}
      {error ? <small className="field-error">{error}</small> : hint && <small className="field-hint">{hint}</small>}
    </label>
  );
}
