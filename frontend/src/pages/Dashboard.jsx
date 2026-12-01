import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { usePolling, useServerNow } from '../lib/hooks.js';
import { countdown, money, smartTime, timeAgo } from '../lib/format.js';
import { EmptyState, ErrorBox, PageHeader, Skeleton } from '../components/common.jsx';
import { EVENT_ICONS, EVENT_LABELS } from '../components/ActivityLog.jsx';
import { ActivityBars, HBars, Sparkline, StatusDonut } from '../components/charts.jsx';
import Icon from '../components/Icon.jsx';

const STATUS_SEGMENTS = [
  { key: 'ACTIVE', label: 'Active', color: 'var(--status-good)' },
  { key: 'UPCOMING', label: 'Upcoming', color: 'var(--series-1)' },
  { key: 'CLOSED', label: 'Closed', color: 'var(--status-neutral)' },
  { key: 'FORCE_CLOSED', label: 'Force closed', color: 'var(--status-warning)' },
];

export default function Dashboard() {
  const { data, error, loading, reload } = usePolling(() => api.dashboard(), 5000);
  const now = useServerNow();
  const navigate = useNavigate();

  if (loading && !data) return <DashboardSkeleton />;
  if (!data) return <ErrorBox error={error} onRetry={reload} />;

  const { counts, liveAuctions, recentActivity, results, statusCounts, bidsByHour } = data;
  const closingSoon = liveAuctions.slice(0, 5);

  return (
    <>
      <PageHeader
        eyebrow="Overview"
        title="Procurement control room"
        subtitle="Live British auctions, bidding activity and results."
        actions={<Link to="/auctions/new" className="btn btn-primary"><Icon name="plus" size={16} />New RFQ</Link>}
      />
      <ErrorBox error={error} onRetry={reload} />

      <section className="kpis" aria-label="Key numbers">
        <Kpi label="Live auctions" value={counts.active} hint={`${counts.upcoming} upcoming`} to="/auctions?status=ACTIVE" accent />
        <Kpi label="Closing in 15 min" value={counts.closingSoon} hint="needs attention" warn={counts.closingSoon > 0} to="/auctions?status=ACTIVE" />
        <Kpi label="Total RFQs" value={counts.totalRfqs} hint="British auctions" to="/auctions" />
        <Kpi label="Supplier participation" value={counts.participationPercent == null ? '—' : `${counts.participationPercent}%`} hint="invited suppliers who bid" />
        <Kpi label="Bids · 24 h" value={counts.bidsLast24h} hint={`${counts.extensionsLast24h} extensions`} spark={bidsByHour.map((h) => h.count)} />
      </section>

      <div className="dash-grid">
        <section className="panel dash-activity">
          <header className="panel-head">
            <div>
              <h2>Bidding activity</h2>
              <p className="panel-sub">Bids per hour, last 24 hours</p>
            </div>
          </header>
          <ActivityBars data={bidsByHour} />
        </section>

        <section className="panel dash-status">
          <header className="panel-head">
            <div>
              <h2>Auction status</h2>
              <p className="panel-sub">Click a status to see those auctions</p>
            </div>
          </header>
          <StatusDonut
            segments={STATUS_SEGMENTS.map((s) => ({ ...s, value: statusCounts[s.key] }))}
            onSelect={(status) => navigate(`/auctions?status=${status}`)}
          />
        </section>

        <section className="panel dash-live">
          <header className="panel-head">
            <div>
              <h2>Closing soonest</h2>
              <p className="panel-sub">Live auctions ordered by close time</p>
            </div>
            <Link to="/auctions?status=ACTIVE" className="link-more">All live <Icon name="chevronRight" size={14} /></Link>
          </header>
          {closingSoon.length === 0 ? (
            <EmptyState title="No auctions are live right now"><Link to="/auctions/new">Create a new RFQ</Link></EmptyState>
          ) : (
            <ul className="live-list">
              {closingSoon.map((r) => {
                const left = r.currentCloseAt - now;
                const total = r.currentCloseAt - r.bidStartAt;
                const progress = Math.min(100, Math.max(0, ((now - r.bidStartAt) / total) * 100));
                const inWindow = left <= r.triggerWindowMinutes * 60000;
                return (
                  <li key={r.id}>
                    <Link to={`/auctions/${r.id}`} className={`live-item ${inWindow ? 'in-window' : ''}`}>
                      <div className="live-top">
                        <span className="live-ref">{r.referenceId}</span>
                        <span className={`live-cd ${inWindow ? 'text-warn' : ''}`}>{countdown(left)}</span>
                      </div>
                      <div className="live-route">{r.origin} <Icon name="arrowRight" size={12} /> {r.destination}</div>
                      <div className="live-progress"><span style={{ width: `${progress}%` }} /></div>
                      <div className="live-bottom">
                        <span><strong>{money(r.lowestBid, r.currency)}</strong> {r.l1Supplier ? `· ${r.l1Supplier}` : '· no bids yet'}</span>
                        <span className="muted">{r.bidCount} bids{r.extensionCount ? ` · ${r.extensionCount} ext` : ''}</span>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="panel dash-feed">
          <header className="panel-head">
            <div>
              <h2>Recent activity</h2>
              <p className="panel-sub">Across all auctions</p>
            </div>
          </header>
          {recentActivity.length === 0 ? (
            <EmptyState title="No activity yet" />
          ) : (
            <ul className="mini-feed">
              {recentActivity.slice(0, 8).map((a) => (
                <li key={a.id} className={`ev-${a.eventType.toLowerCase()}`}>
                  <span className="ft-icon"><Icon name={EVENT_ICONS[a.eventType]} size={13} /></span>
                  <div>
                    <div className="mini-feed-head">
                      <Link to={`/auctions/${a.rfqId}`}>{a.referenceId}</Link>
                      <span className="muted" title={smartTime(a.createdAt, now)}>{timeAgo(a.createdAt, now)}</span>
                    </div>
                    <p><span className="mini-feed-type">{EVENT_LABELS[a.eventType]}.</span> {a.message}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel dash-results">
          <header className="panel-head">
            <div>
              <h2>Results from finished RFQs</h2>
              <p className="panel-sub">How far the final L1 price ended below the average opening quote</p>
            </div>
          </header>
          <div className="results-grid">
            <div>
              <h3 className="mini-title">Average price drop</h3>
              <HBars
                format={(v) => `${v}%`}
                rows={[
                  { label: 'British auctions', value: results.british.avgPriceDropPercent },
                  { label: 'Standard RFQs', value: results.standard.avgPriceDropPercent },
                  { label: 'Extended auctions', value: results.extended.avgPriceDropPercent },
                  { label: 'Not extended', value: results.notExtended.avgPriceDropPercent },
                ]}
              />
            </div>
            <div>
              <h3 className="mini-title">Average bids per RFQ</h3>
              <HBars
                rows={[
                  { label: 'British auctions', value: results.british.avgBidsPerRfq },
                  { label: 'Standard RFQs', value: results.standard.avgBidsPerRfq },
                  { label: 'Extended auctions', value: results.extended.avgBidsPerRfq },
                  { label: 'Not extended', value: results.notExtended.avgBidsPerRfq },
                ]}
              />
            </div>
          </div>
          <p className="footnote">
            Based on {results.british.rfqCount} finished British auctions and {results.standard.rfqCount} standard RFQs.
          </p>
        </section>
      </div>
    </>
  );
}

function Kpi({ label, value, hint, to, warn, accent, spark }) {
  const body = (
    <>
      <span className="kpi-label">{label}</span>
      <span className={`kpi-value ${warn ? 'text-warn' : ''} ${accent ? 'kpi-accent' : ''}`}>{value}</span>
      <span className="kpi-hint">{hint}</span>
      {spark && <Sparkline values={spark} />}
    </>
  );
  return to ? <Link to={to} className="kpi kpi-link">{body}</Link> : <div className="kpi">{body}</div>;
}

function DashboardSkeleton() {
  return (
    <>
      <Skeleton className="sk-title" />
      <div className="kpis">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="sk-kpi" />)}</div>
      <div className="dash-grid">
        <Skeleton className="sk-panel dash-activity" />
        <Skeleton className="sk-panel dash-status" />
      </div>
    </>
  );
}
