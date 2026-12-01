import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { usePolling, useServerNow } from '../lib/hooks.js';
import { money, smartTime } from '../lib/format.js';
import { CountdownText, EmptyState, ErrorBox, Loading, StatusBadge } from '../components/common.jsx';

const STATUS_FILTERS = [
  ['', 'All'],
  ['ACTIVE', 'Active'],
  ['UPCOMING', 'Upcoming'],
  ['CLOSED', 'Closed'],
  ['FORCE_CLOSED', 'Force closed'],
];

export default function AuctionList() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const type = params.get('type') ?? 'british';
  const search = params.get('q') ?? '';
  const [searchInput, setSearchInput] = useState(search);
  const now = useServerNow();
  const navigate = useNavigate();

  // Wait until the user stops typing before searching.
  useEffect(() => {
    const timer = setTimeout(() => updateParam('q', searchInput.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  function updateParam(key, value) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
  }

  const { data, error, loading, reload } = usePolling(
    () => api.rfqs({ status, type, search }),
    10000,
    [status, type, search]
  );
  const rfqs = data?.rfqs ?? [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Auctions</h1>
          <p className="muted">All RFQs with their current lowest bid and close times.</p>
        </div>
        <Link to="/auctions/new" className="btn btn-primary">New RFQ</Link>
      </div>

      <div className="toolbar">
        <div className="segmented" role="group" aria-label="Filter by status">
          {STATUS_FILTERS.map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={status === value ? 'active' : ''}
              onClick={() => updateParam('status', value)}
            >
              {label}
            </button>
          ))}
        </div>
        <select value={type} onChange={(e) => updateParam('type', e.target.value === 'british' ? '' : e.target.value)} aria-label="RFQ type">
          <option value="british">British auctions</option>
          <option value="standard">Standard RFQs</option>
          <option value="all">All RFQs</option>
        </select>
        <input
          type="search"
          className="toolbar-search"
          placeholder="Search by ID, name or city"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
        />
      </div>

      <ErrorBox error={error} onRetry={reload} />

      <section className="panel panel-flush">
        {loading && !data ? (
          <Loading />
        ) : rfqs.length === 0 ? (
          <EmptyState title="No RFQs match these filters">
            {status || search || type !== 'british' ? (
              <button type="button" className="btn btn-small" onClick={() => { setSearchInput(''); setParams({}); }}>
                Clear filters
              </button>
            ) : (
              <Link to="/auctions/new">Create the first RFQ</Link>
            )}
          </EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table table-click">
              <thead>
                <tr>
                  <th>RFQ</th>
                  <th>Route</th>
                  <th className="num">Current lowest bid</th>
                  <th>Current close time</th>
                  <th>Forced close time</th>
                  <th>Status</th>
                  <th className="num">Bids</th>
                </tr>
              </thead>
              <tbody>
                {rfqs.map((r) => (
                  <tr key={r.id} onClick={() => navigate(`/auctions/${r.id}`)}>
                    <td>
                      <Link to={`/auctions/${r.id}`} className="strong" onClick={(e) => e.stopPropagation()}>{r.referenceId}</Link>
                      <div className="sub">{r.name}</div>
                    </td>
                    <td className="nowrap">{r.origin} → {r.destination}</td>
                    <td className="num">
                      <span className="strong">{money(r.lowestBid, r.currency)}</span>
                      <div className="sub">{r.l1Supplier ?? 'No bids yet'}</div>
                    </td>
                    <td className="nowrap">
                      {smartTime(r.currentCloseAt, now)}
                      {r.extensionCount > 0 && <span className="tag">+{r.extensionCount} ext</span>}
                      <div className="sub">
                        <CountdownText target={r.status === 'UPCOMING' ? r.bidStartAt : r.currentCloseAt} now={now} status={r.status} />
                      </div>
                    </td>
                    <td className="nowrap">{r.isBritishAuction ? smartTime(r.forcedCloseAt, now) : <span className="muted">Standard RFQ</span>}</td>
                    <td><StatusBadge status={r.status} /></td>
                    <td className="num">{r.bidCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
