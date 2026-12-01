import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { money, smartTime } from '../lib/format.js';
import { useToast } from './Toast.jsx';
import Icon from './Icon.jsx';

const newBidId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

function inDays(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

const EMPTY = {
  carrierName: '',
  freightCharges: '',
  originCharges: '',
  destinationCharges: '',
  transitDays: '',
  quoteValidUntil: inDays(14),
  notes: '',
};

const toCents = (v) => (v === '' || Number.isNaN(Number(v)) ? 0 : Math.round(Number(v) * 100));

// Guess what the backend will do with this bid. Only a preview: the server decides.
function previewBid(rfq, ranking, supplierId, total, now) {
  const others = ranking.filter((r) => r.supplierId !== supplierId);
  const mine = ranking.find((r) => r.supplierId === supplierId);
  const expectedRank = 1 + others.filter((r) => r.totalAmount <= total).length;
  const inWindow = rfq.isBritishAuction && now >= rfq.currentCloseAt - rfq.triggerWindowMinutes * 60000;

  let extends_ = false;
  if (inWindow && rfq.currentCloseAt < rfq.forcedCloseAt) {
    if (rfq.triggerType === 'BID_RECEIVED') extends_ = true;
    if (rfq.triggerType === 'L1_CHANGE') extends_ = expectedRank === 1 && ranking.length > 0 && ranking[0].supplierId !== supplierId;
    if (rfq.triggerType === 'ANY_RANK_CHANGE') {
      extends_ = mine ? expectedRank !== mine.rank : expectedRank <= others.length;
    }
  }
  return { expectedRank, extends_ };
}

export default function BidForm({ rfq, ranking, suppliers, now, supplierId, onSupplierChange, onPlaced }) {
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState(null);
  const [edited, setEdited] = useState(false);
  const [serverError, setServerError] = useState(null);
  const bidIdRef = useRef(newBidId());
  const toast = useToast();

  const mine = ranking.find((r) => r.supplierId === supplierId);
  const l1 = ranking[0];
  const total = toCents(form.freightCharges) + toCents(form.originCharges) + toCents(form.destinationCharges);
  const isOpen = rfq.status === 'ACTIVE';

  // Fill the form with the supplier's last quote so they only need to change the price.
  useEffect(() => {
    setErrors({});
    setServerError(null);
    setResult(null);
    setEdited(false);
    bidIdRef.current = newBidId();
    if (mine) {
      setForm({
        carrierName: mine.carrierName,
        freightCharges: String(mine.freightCharges / 100),
        originCharges: String(mine.originCharges / 100),
        destinationCharges: String(mine.destinationCharges / 100),
        transitDays: String(mine.transitDays),
        quoteValidUntil: mine.quoteValidUntil,
        notes: mine.notes ?? '',
      });
    } else {
      setForm(EMPTY);
    }
    // Only when the selected supplier changes, not on every ranking refresh.
  }, [supplierId]);

  const preview = useMemo(
    () => (supplierId && total > 0 ? previewBid(rfq, ranking, supplierId, total, now) : null),
    [rfq, ranking, supplierId, total, now]
  );

  function setField(name, value) {
    setForm((f) => ({ ...f, [name]: value }));
    setErrors((e) => ({ ...e, [name]: undefined }));
    setEdited(true);
    bidIdRef.current = newBidId(); // changed bid = new bid ID
  }

  function validate() {
    const e = {};
    if (!form.carrierName.trim()) e.carrierName = 'Enter the carrier name';
    for (const key of ['freightCharges', 'originCharges', 'destinationCharges']) {
      if (form[key] === '' || Number.isNaN(Number(form[key])) || Number(form[key]) < 0) e[key] = 'Enter 0 or more';
    }
    if (!e.freightCharges && total <= 0) e.freightCharges = 'Total must be more than 0';
    if (mine && total >= mine.totalAmount) e.freightCharges = `Total must be below your last bid (${money(mine.totalAmount, rfq.currency)})`;
    const days = Number(form.transitDays);
    if (!Number.isInteger(days) || days < 1 || days > 120) e.transitDays = '1 to 120 days';
    if (!form.quoteValidUntil) e.quoteValidUntil = 'Pick a date';
    return e;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setResult(null);
    setServerError(null);
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length > 0) return;

    setSubmitting(true);
    try {
      const res = await api.placeBid(rfq.id, {
        supplierId,
        carrierName: form.carrierName,
        freightCharges: Number(form.freightCharges),
        originCharges: Number(form.originCharges),
        destinationCharges: Number(form.destinationCharges),
        transitDays: Number(form.transitDays),
        quoteValidUntil: form.quoteValidUntil,
        notes: form.notes,
        clientBidId: bidIdRef.current,
      });
      bidIdRef.current = newBidId();
      setResult(res);
      setEdited(false);
      onPlaced(res);
      toast({
        type: 'success',
        title: res.duplicate ? 'Bid was already saved' : `Bid placed · you are L${res.rank}`,
        body: res.extension
          ? `Auction extended to ${smartTime(res.extension.newCloseAt)}${res.extension.cappedAtForced ? ' (forced close limit)' : ''}.`
          : res.limitReached ? 'Trigger met, but the auction is already at its forced close time.' : undefined,
      });
    } catch (err) {
      setServerError(err);
      if (err.fields) setErrors(err.fields);
      toast({ type: 'error', title: 'Bid not placed', body: err.message });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="bid-form" onSubmit={handleSubmit} noValidate>
      <label className="field">
        <span>Bidding as</span>
        <select value={supplierId ?? ''} onChange={(e) => onSupplierChange(e.target.value ? Number(e.target.value) : null)}>
          <option value="">Select a supplier…</option>
          {suppliers.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>
      </label>

      {!isOpen && (
        <div className="alert alert-muted">
          <Icon name="info" size={15} />
          {rfq.status === 'UPCOMING'
            ? `Bidding opens at ${smartTime(rfq.bidStartAt, now)}.`
            : 'Bidding is closed. No more bids can be placed.'}
        </div>
      )}

      {supplierId && (
        <div className="position">
          <div>
            <span className="position-label">Your position</span>
            <span className="position-value">{mine ? `L${mine.rank}` : 'No bid yet'}</span>
          </div>
          <div>
            <span className="position-label">Your last bid</span>
            <span className="position-value">{mine ? money(mine.totalAmount, rfq.currency) : '—'}</span>
          </div>
          <div>
            <span className="position-label">L1 price</span>
            <span className="position-value">{l1 ? money(l1.totalAmount, rfq.currency) : '—'}</span>
          </div>
        </div>
      )}

      {supplierId && isOpen && (
        <fieldset disabled={submitting} className="bid-fields">
          <Field label="Carrier name" error={errors.carrierName} wide>
            <input value={form.carrierName} onChange={(e) => setField('carrierName', e.target.value)} placeholder="e.g. Emirates SkyCargo" maxLength={80} />
          </Field>
          <Field label={`Freight (${rfq.currency})`} error={errors.freightCharges}>
            <input type="number" min="0" step="0.01" inputMode="decimal" value={form.freightCharges} onChange={(e) => setField('freightCharges', e.target.value)} />
          </Field>
          <Field label={`Origin charges (${rfq.currency})`} error={errors.originCharges}>
            <input type="number" min="0" step="0.01" inputMode="decimal" value={form.originCharges} onChange={(e) => setField('originCharges', e.target.value)} />
          </Field>
          <Field label={`Destination charges (${rfq.currency})`} error={errors.destinationCharges}>
            <input type="number" min="0" step="0.01" inputMode="decimal" value={form.destinationCharges} onChange={(e) => setField('destinationCharges', e.target.value)} />
          </Field>
          <Field label="Transit time (days)" error={errors.transitDays}>
            <input type="number" min="1" max="120" step="1" value={form.transitDays} onChange={(e) => setField('transitDays', e.target.value)} />
          </Field>
          <Field label="Quote valid until" error={errors.quoteValidUntil} wide>
            <input type="date" value={form.quoteValidUntil} onChange={(e) => setField('quoteValidUntil', e.target.value)} />
          </Field>
          <Field label="Notes (optional)" error={errors.notes} wide>
            <input value={form.notes} onChange={(e) => setField('notes', e.target.value)} maxLength={300} placeholder="Routing, free storage days, etc." />
          </Field>

          <div className="bid-total">
            <div>
              <span className="position-label">New total</span>
              <span className="bid-total-value">{money(total, rfq.currency)}</span>
            </div>
            {preview && (edited || !result) && (
              <div className="bid-preview">
                {mine && total >= mine.totalAmount ? (
                  <span className="text-error">Must be lower than your last bid</span>
                ) : (
                  <>
                    <span>Expected rank: <strong>L{preview.expectedRank}</strong></span>
                    {preview.extends_ && <span className="text-warn">This bid should extend the auction</span>}
                  </>
                )}
              </div>
            )}
          </div>

          <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
            {submitting ? 'Placing bid…' : mine ? 'Lower my bid' : 'Place bid'}
          </button>
        </fieldset>
      )}

      {serverError && <div className="alert alert-error" role="alert">{serverError.message}</div>}

      {result && (
        <div className="alert alert-success" role="status">
          {result.duplicate ? 'This bid was already saved.' : `Bid placed. You are now L${result.rank}.`}
          {result.extension && (
            <div>
              Auction extended to <strong>{smartTime(result.extension.newCloseAt, now)}</strong>
              {result.extension.cappedAtForced ? ' (forced close limit)' : ''}.
            </div>
          )}
          {result.limitReached && <div>The trigger was met, but the auction is already at its forced close time.</div>}
        </div>
      )}
    </form>
  );
}

function Field({ label, error, wide, children }) {
  return (
    <label className={`field ${wide ? 'field-wide' : ''} ${error ? 'has-error' : ''}`}>
      <span>{label}</span>
      {children}
      {error && <small className="field-error">{error}</small>}
    </label>
  );
}
