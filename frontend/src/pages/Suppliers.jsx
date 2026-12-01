import { useState } from 'react';
import { api } from '../lib/api.js';
import { usePolling } from '../lib/hooks.js';
import { EmptyState, ErrorBox, Loading, PageHeader } from '../components/common.jsx';
import { useToast } from '../components/Toast.jsx';

const EMPTY = { name: '', code: '', contactEmail: '' };

export default function Suppliers() {
  const { data, error, loading, reload } = usePolling(() => api.suppliers(), 0);
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);
  const toast = useToast();

  function setField(name, value) {
    setForm((f) => ({ ...f, [name]: value }));
    setErrors((e) => ({ ...e, [name]: undefined }));
    setMessage(null);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    const e = {};
    if (!form.name.trim()) e.name = 'Enter the supplier name';
    if (!/^[A-Za-z0-9]{2,12}$/.test(form.code.trim())) e.code = '2-12 letters or digits';
    if (form.contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.contactEmail)) e.contactEmail = 'Email is not valid';
    setErrors(e);
    if (Object.keys(e).length) return;

    setSaving(true);
    try {
      const { supplier } = await api.createSupplier(form);
      setForm(EMPTY);
      setMessage({ type: 'success', text: `${supplier.name} added.` });
      toast({ type: 'success', title: `${supplier.name} added`, body: 'You can now invite them to RFQs.' });
      reload();
    } catch (err) {
      setErrors(err.fields ?? {});
      setMessage({ type: 'error', text: err.message });
    } finally {
      setSaving(false);
    }
  }

  const suppliers = data?.suppliers ?? [];

  return (
    <>
      <PageHeader eyebrow="Suppliers" title="Supplier directory" subtitle="Freight forwarders and carriers who can be invited to RFQs." />

      <div className="detail-grid">
        <section className="panel panel-flush">
          {loading && !data ? (
            <Loading />
          ) : !data ? (
            <ErrorBox error={error} onRetry={reload} />
          ) : suppliers.length === 0 ? (
            <EmptyState title="No suppliers yet">Add your first supplier with the form.</EmptyState>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Supplier</th>
                    <th>Code</th>
                    <th>Contact</th>
                    <th className="num">Invited to</th>
                    <th className="num">Bids placed</th>
                  </tr>
                </thead>
                <tbody>
                  {suppliers.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <span className="supplier-name"><span className="avatar" aria-hidden="true">{s.name.slice(0, 2).toUpperCase()}</span>{s.name}</span>
                      </td>
                      <td className="mono">{s.code}</td>
                      <td>{s.contactEmail ?? <span className="muted">—</span>}</td>
                      <td className="num">{s.rfqCount} RFQ{s.rfqCount === 1 ? '' : 's'}</td>
                      <td className="num">{s.bidCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <aside>
          <section className="panel">
            <div className="panel-head">
              <h2>Add a supplier</h2>
            </div>
            <form onSubmit={handleSubmit} noValidate className="stack">
              <label className={`field ${errors.name ? 'has-error' : ''}`}>
                <span>Name</span>
                <input value={form.name} onChange={(e) => setField('name', e.target.value)} placeholder="e.g. Skyline Air Logistics" maxLength={100} />
                {errors.name && <small className="field-error">{errors.name}</small>}
              </label>
              <label className={`field ${errors.code ? 'has-error' : ''}`}>
                <span>Short code</span>
                <input value={form.code} onChange={(e) => setField('code', e.target.value.toUpperCase())} placeholder="SKYAIR" maxLength={12} />
                {errors.code ? <small className="field-error">{errors.code}</small> : <small className="field-hint">Must be unique</small>}
              </label>
              <label className={`field ${errors.contactEmail ? 'has-error' : ''}`}>
                <span>Contact email (optional)</span>
                <input type="email" value={form.contactEmail} onChange={(e) => setField('contactEmail', e.target.value)} maxLength={120} />
                {errors.contactEmail && <small className="field-error">{errors.contactEmail}</small>}
              </label>
              {message && <div className={`alert alert-${message.type}`} role="status">{message.text}</div>}
              <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Adding…' : 'Add supplier'}</button>
            </form>
          </section>
        </aside>
      </div>
    </>
  );
}
