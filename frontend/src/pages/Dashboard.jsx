import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { usePolling, useServerNow } from '../lib/hooks.js';
import { money, smartTime, timeAgo } from '../lib/format.js';
import { CountdownText, EmptyState, ErrorBox, Loading } from '../components/common.jsx';
import { EVENT_LABELS } from '../components/ActivityLog.jsx';

export default function Dashboard() {
  const { data, error, loading, reload } = usePolling(() => api.dashboard(), 5000);
  const now = useServerNow();
  const navigate = useNavigate();

  if (loading && !data) return <Loading />;
  if (!data) return <ErrorBox error={error} onRetry={reload} />;

  const { counts, liveAuctions, recentActivity, results } = data;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Dashboard</h1>
          <p className="muted">Live British auctions and recent bidding activity.</p>
        </div>
        <Link to="/auctions/new" className="btn btn-primary">New RFQ</Link>
      </div>
      <ErrorBox error={error} onRetry={reload} />

      <div className="stat-strip">
        <Stat label="Live auctions" value={counts.active} to="/auctions?status=ACTIVE" />
        <Stat label="Closing in 15 min" value={counts.closingSoon} warn={counts.closingSoon > 0} to="/auctions?status=ACTIVE" />
        <Stat label="Upcoming" value={counts.upcoming} to="/auctions?status=UPCOMING" />
        <Stat label="Bids in last 24 h" value={counts.bidsLast24h} />
        <Stat label="Extensions in last 24 h" value={counts.extensionsLast24h} />
      </div>

      <div className="grid-main">
        <div className="col-main">
        <section className="panel">
          <div className="panel-head">
            <h2>Live auctions</h2>
            <Link to="/auctions">View all auctions</Link>
          </div>
          {liveAuctions.length === 0 ? (
            <EmptyState title="No auctions are live right now">
              <Link to="/auctions/new">Create a new RFQ</Link>
            </EmptyState>
          ) : (
            <div className="table-wrap">
              <table className="table table-click">
                <thead>
                  <tr>
                    <th>RFQ</th>
                    <th className="num">Lowest bid</th>
                    <th>Closes in</th>
                    <th className="num">Bids</th>
                  </tr>
                </thead>
                <tbody>
                  {liveAuctions.map((r) => (
                    <tr key={r.id} onClick={() => navigate(`/auctions/${r.id}`)}>
                      <td>
                        <Link to={`/auctions/${r.id}`} className="strong" onClick={(e) => e.stopPropagation()}>{r.referenceId}</Link>
                        <div className="sub">{r.origin} → {r.destination}</div>
                      </td>
                      <td className="num">
                        <span className="strong">{money(r.lowestBid, r.currency)}</span>
                        <div className="sub">{r.l1Supplier ?? 'No bids yet'}</div>
                      </td>
                      <td>
                        <CountdownText target={r.currentCloseAt} now={now} status="ACTIVE" />
                        <div className="sub">
                          {r.extensionCount > 0 ? `extended ${r.extensionCount}×` : 'not extended'}
                        </div>
                      </td>
                      <td className="num">{r.bidCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section className="panel">
          <div className="panel-head">
            <h2>Results from finished RFQs</h2>
          </div>
          <p className="muted small panel-note">
            Price drop is how far the final L1 price ended below the average of each supplier's first quote.
          </p>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Group</th>
                  <th className="num">Finished RFQs</th>
                  <th className="num">Avg bids per RFQ</th>
                  <th className="num">Avg price drop</th>
                </tr>
              </thead>
              <tbody>
                <ResultRow label="British auctions" row={results.british} />
                <ResultRow label="Standard RFQs (no auction)" row={results.standard} />
                <ResultRow label="British auctions that were extended" row={results.extended} />
                <ResultRow label="British auctions with no extension" row={results.notExtended} />
              </tbody>
            </table>
          </div>
        </section>
        </div>

        <section className="panel">
          <div className="panel-head">
            <h2>Recent activity</h2>
          </div>
          {recentActivity.length === 0 ? (
            <EmptyState title="No activity yet" />
          ) : (
            <ul className="feed">
              {recentActivity.map((a) => (
                <li key={a.id} className={`feed-item ev-${a.eventType.toLowerCase()}`}>
                  <div className="feed-meta">
                    <Link to={`/auctions/${a.rfqId}`}>{a.referenceId}</Link>
                    <span className="muted" title={smartTime(a.createdAt, now)}>{timeAgo(a.createdAt, now)}</span>
                  </div>
                  <div className="feed-type">{EVENT_LABELS[a.eventType]}</div>
                  <div className="feed-text">{a.message}</div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

    </>
  );
}

function Stat({ label, value, to, warn }) {
  const body = (
    <>
      <span className={`stat-value ${warn ? 'text-warn' : ''}`}>{value}</span>
      <span className="stat-label">{label}</span>
    </>
  );
  return to ? <Link to={to} className="stat stat-link">{body}</Link> : <div className="stat">{body}</div>;
}

function ResultRow({ label, row }) {
  return (
    <tr>
      <td>{label}</td>
      <td className="num">{row.rfqCount}</td>
      <td className="num">{row.avgBidsPerRfq ?? '—'}</td>
      <td className="num">{row.avgPriceDropPercent == null ? '—' : `${row.avgPriceDropPercent}%`}</td>
    </tr>
  );
}
