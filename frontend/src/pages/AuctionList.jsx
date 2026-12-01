import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { usePolling, useServerNow } from '../lib/hooks.js';
import { countdown, money, smartTime } from '../lib/format.js';
import { EmptyState, ErrorBox, PageHeader, Skeleton, StatusBadge } from '../components/common.jsx';
import Icon from '../components/Icon.jsx';

const STATUS_TABS = [
  ['', 'All'],
  ['ACTIVE', 'Active'],
  ['UPCOMING', 'Upcoming'],
  ['CLOSED', 'Closed'],
  ['FORCE_CLOSED', 'Force closed'],
];

const SORTS = {
  close: { label: 'Close time', get: (r) => r.currentCloseAt },
  lowest: { label: 'Lowest bid', get: (r) => r.lowestBid ?? Infinity },
  bids: { label: 'Bids', get: (r) => r.bidCount },
};

export default function AuctionList() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const type = params.get('type') ?? 'british';
  const search = params.get('q') ?? '';
  const sortKey = params.get('sort') ?? '';
  const sortDir = params.get('dir') === 'desc' ? -1 : 1;
  const [searchInput, setSearchInput] = useState(search);
  const now = useServerNow();
  const navigate = useNavigate();

  function updateParams(changes) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
  }

  // Wait until the user stops typing before searching.
  useEffect(() => {
    const timer = setTimeout(() => updateParams({ q: searchInput.trim() }), 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Status is filtered here so every tab can show its count.
  const { data, error, loading, reload } = usePolling(() => api.rfqs({ type, search }), 10000, [type, search]);
  const all = data?.rfqs ?? [];
  const counts = useMemo(() => {
    const c = { '': all.length };
    for (const r of all) c[r.status] = (c[r.status] ?? 0) + 1;
    return c;
  }, [all]);

  const rows = useMemo(() => {
    const filtered = status ? all.filter((r) => r.status === status) : all;
    if (!SORTS[sortKey]) return filtered; // server order: live first, closing soonest
    const get = SORTS[sortKey].get;
    return [...filtered].sort((a, b) => (get(a) - get(b)) * sortDir);
  }, [all, status, sortKey, sortDir]);

  function toggleSort(key) {
    if (sortKey !== key) updateParams({ sort: key, dir: '' });
    else if (sortDir === 1) updateParams({ dir: 'desc' });
    else updateParams({ sort: '', dir: '' });
  }

  const SortHeader = ({ k, className = '' }) => (
    <th className={className} aria-sort={sortKey === k ? (sortDir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className={`th-sort ${sortKey === k ? 'active' : ''}`} onClick={() => toggleSort(k)}>
        {SORTS[k].label}
        <Icon name="sort" size={12} />
      </button>
    </th>
  );

  return (
    <>
      <PageHeader
        eyebrow="Auctions"
        title="All auctions"
        subtitle="Current lowest bid, close times and status for every RFQ."
        actions={<Link to="/auctions/new" className="btn btn-primary"><Icon name="plus" size={16} />New RFQ</Link>}
      />

      <div className="toolbar">
        <div className="tabs-pill" role="tablist" aria-label="Filter by status">
          {STATUS_TABS.map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={status === value}
              className={`${status === value ? 'active' : ''} tab-${value.toLowerCase() || 'all'}`}
              onClick={() => updateParams({ status: value })}
            >
              {label}
              <span className="count">{counts[value] ?? 0}</span>
            </button>
          ))}
        </div>
        <div className="toolbar-right">
          <select value={type} onChange={(e) => updateParams({ type: e.target.value === 'british' ? '' : e.target.value })} aria-label="RFQ type">
            <option value="british">British auctions</option>
            <option value="standard">Standard RFQs</option>
            <option value="all">All RFQs</option>
          </select>
          <label className="search">
            <Icon name="search" size={15} />
            <input type="search" placeholder="Search ID, name or city" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} aria-label="Search" />
          </label>
        </div>
      </div>

      <ErrorBox error={error} onRetry={reload} />

      <section className="panel panel-flush">
        {loading && !data ? (
          <div className="sk-rows">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="sk-row" />)}</div>
        ) : rows.length === 0 ? (
          <EmptyState title="No RFQs match these filters">
            {status || search || type !== 'british' ? (
              <button type="button" className="btn btn-small" onClick={() => { setSearchInput(''); setParams({}); }}>Clear filters</button>
            ) : (
              <Link to="/auctions/new">Create the first RFQ</Link>
            )}
          </EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table table-click auction-table">
              <thead>
                <tr>
                  <th>RFQ</th>
                  <th>Route</th>
                  <SortHeader k="lowest" className="num" />
                  <SortHeader k="close" />
                  <th>Forced close</th>
                  <th>Status</th>
                  <SortHeader k="bids" className="num" />
                  <th aria-label="Open" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const live = r.status === 'ACTIVE';
                  const progress = live ? Math.min(100, Math.max(0, ((now - r.bidStartAt) / (r.currentCloseAt - r.bidStartAt)) * 100)) : 0;
                  const inWindow = live && r.isBritishAuction && r.currentCloseAt - now <= r.triggerWindowMinutes * 60000;
                  return (
                    <tr key={r.id} className={`row-${r.status.toLowerCase()}`} onClick={() => navigate(`/auctions/${r.id}`)}>
                      <td>
                        <Link to={`/auctions/${r.id}`} className="ref-link" onClick={(e) => e.stopPropagation()}>{r.referenceId}</Link>
                        <div className="sub">{r.name}</div>
                      </td>
                      <td className="route-cell">
                        <span>{r.origin}</span>
                        <Icon name="arrowRight" size={12} />
                        <span>{r.destination}</span>
                      </td>
                      <td className="num">
                        <span className="amount">{money(r.lowestBid, r.currency)}</span>
                        <div className="sub">{r.l1Supplier ?? 'No bids yet'}</div>
                      </td>
                      <td className="close-cell">
                        <div className="close-line">
                          <span>{smartTime(r.currentCloseAt, now)}</span>
                          {r.extensionCount > 0 && <span className="tag tag-ext">+{r.extensionCount} ext</span>}
                        </div>
                        {live && (
                          <>
                            <div className={`mini-progress ${inWindow ? 'warn' : ''}`}><span style={{ width: `${progress}%` }} /></div>
                            <span className={`sub mono ${inWindow ? 'text-warn' : ''}`}>{countdown(r.currentCloseAt - now)} left</span>
                          </>
                        )}
                        {r.status === 'UPCOMING' && <span className="sub">starts in {countdown(r.bidStartAt - now)}</span>}
                      </td>
                      <td className="nowrap">{r.isBritishAuction ? smartTime(r.forcedCloseAt, now) : <span className="muted">Standard RFQ</span>}</td>
                      <td><StatusBadge status={r.status} /></td>
                      <td className="num">{r.bidCount}</td>
                      <td className="chev"><Icon name="chevronRight" size={16} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
