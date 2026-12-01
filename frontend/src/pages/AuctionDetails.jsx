import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { usePolling, useServerNow } from '../lib/hooks.js';
import { dateOnly, money, smartTime, triggerLabel } from '../lib/format.js';
import { EmptyState, ErrorBox, Skeleton, StatusBadge } from '../components/common.jsx';
import AuctionClock, { AuctionTimeline } from '../components/AuctionClock.jsx';
import RankingBoard from '../components/RankingBoard.jsx';
import RankingTable, { BidHistory } from '../components/RankingTable.jsx';
import BidForm from '../components/BidForm.jsx';
import ActivityLog from '../components/ActivityLog.jsx';
import { PriceHistory } from '../components/charts.jsx';
import { useToast } from '../components/Toast.jsx';
import Icon from '../components/Icon.jsx';

export default function AuctionDetails() {
  const { id } = useParams();
  const now = useServerNow();
  const toast = useToast();
  const [rankView, setRankView] = useState('race');
  const [logView, setLogView] = useState('activity');
  const [supplierId, setSupplierId] = useState(null);
  const { data, error, loading, reload, setData } = usePolling(() => api.rfq(id), 3000, [id]);
  const rfq = data?.rfq;

  // Reload right when the countdown hits zero instead of waiting for the next poll.
  const reloadedFor = useRef(null);
  useEffect(() => {
    if (!rfq) return;
    const boundary = rfq.status === 'UPCOMING' ? rfq.bidStartAt : rfq.status === 'ACTIVE' ? rfq.currentCloseAt : null;
    if (boundary && now >= boundary && reloadedFor.current !== boundary) {
      reloadedFor.current = boundary;
      reload();
    }
  }, [now, rfq, reload]);

  // Tell the user when someone else's bid extends the auction, or when it closes.
  const seen = useRef(null);
  const ownExtensionIds = useRef(new Set());
  useEffect(() => {
    if (!data) return;
    const snapshot = { id: data.rfq.id, ext: data.extensions.length, status: data.rfq.status };
    const prev = seen.current;
    seen.current = snapshot;
    if (!prev || prev.id !== snapshot.id) return;
    const last = data.extensions[data.extensions.length - 1];
    if (snapshot.ext > prev.ext && !ownExtensionIds.current.has(last.id)) {
      toast({ type: 'info', title: `Auction extended to ${smartTime(last.newCloseAt)}`, body: last.reason });
    }
    if (prev.status === 'ACTIVE' && snapshot.status !== 'ACTIVE') {
      toast({ type: 'info', title: snapshot.status === 'FORCE_CLOSED' ? 'Auction force closed' : 'Auction closed', body: 'Bidding has stopped.' });
    }
  }, [data, toast]);

  if (loading && !data) return <DetailsSkeleton />;
  if (!data) {
    if (error?.status === 404) {
      return <EmptyState title="This RFQ does not exist"><Link to="/auctions">Back to all auctions</Link></EmptyState>;
    }
    return <ErrorBox error={error} onRetry={reload} />;
  }

  const { ranking, bids, extensions, activity, invitedSuppliers } = data;
  const l1 = ranking[0];
  const opening = bids.length ? [...bids].sort((a, b) => a.submittedAt - b.submittedAt || a.bidId - b.bidId)[0].totalAmount : null;
  const dropPercent = l1 && opening ? ((opening - l1.totalAmount) / opening) * 100 : null;
  const biddingCount = ranking.length;

  function handlePlaced(result) {
    // Show the new ranking straight away, then fetch the full details.
    // The bid form already reports our own extension, so skip its toast.
    if (result.extension) ownExtensionIds.current.add(result.extension.id);
    setData((d) => ({ ...d, ranking: result.ranking, rfq: { ...d.rfq, ...result.rfq } }));
    reload();
  }

  return (
    <>
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link to="/auctions">Auctions</Link>
        <Icon name="chevronRight" size={12} />
        <span>{rfq.referenceId}</span>
      </nav>

      <section className="hero">
        <div className="hero-main">
          <div className="hero-title-row">
            <h1 className="hero-ref">{rfq.referenceId}</h1>
            <StatusBadge status={rfq.status} />
            {!rfq.isBritishAuction && <span className="tag">Standard RFQ</span>}
          </div>
          <p className="hero-name">{rfq.name}</p>
          <div className="route">
            <span className="route-end">{rfq.origin}</span>
            <span className="route-line" aria-hidden="true"><Icon name="plane" size={15} /></span>
            <span className="route-end">{rfq.destination}</span>
          </div>
          <dl className="chips">
            <div><dt>Pickup</dt><dd>{dateOnly(rfq.pickupDate)}</dd></div>
            {rfq.isBritishAuction && <div><dt>Extends on</dt><dd>{triggerLabel(rfq.triggerType)}</dd></div>}
            {rfq.isBritishAuction && <div><dt>Window / extension</dt><dd>{rfq.triggerWindowMinutes} / {rfq.extensionMinutes} min</dd></div>}
            <div><dt>Suppliers bidding</dt><dd>{biddingCount} of {invitedSuppliers.length}</dd></div>
          </dl>
        </div>
        <AuctionClock rfq={rfq} now={now} />
      </section>

      <ErrorBox error={error} onRetry={reload} />

      <section className="panel summary-bar">
        <div className="summary-stats">
          <div className="stat-l1">
            <span className="stat-label">Current lowest bid</span>
            <span className="stat-big">{l1 ? money(l1.totalAmount, rfq.currency) : '—'}</span>
            <span className="stat-sub">{l1 ? `L1 · ${l1.supplierName}` : 'No bids yet'}</span>
          </div>
          <div>
            <span className="stat-label">Since opening</span>
            <span className="stat-mid">{dropPercent == null ? '—' : `−${dropPercent.toFixed(1)}%`}</span>
            <span className="stat-sub">{opening ? `from ${money(opening, rfq.currency)}` : 'waiting for bids'}</span>
          </div>
          <div>
            <span className="stat-label">Extensions</span>
            <span className="stat-mid">{rfq.isBritishAuction ? rfq.extensionCount : '—'}</span>
            <span className="stat-sub">{rfq.isBritishAuction ? `${Math.round((rfq.forcedCloseAt - rfq.currentCloseAt) / 60000)} min left before forced close` : 'not a British auction'}</span>
          </div>
          <div>
            <span className="stat-label">Bids</span>
            <span className="stat-mid">{bids.length}</span>
            <span className="stat-sub">from {biddingCount} supplier{biddingCount === 1 ? '' : 's'}</span>
          </div>
        </div>
        {rfq.isBritishAuction && <AuctionTimeline rfq={rfq} extensions={extensions} now={now} />}
      </section>

      <div className="detail-grid detail-panels">
        <div className="col-main">
          <section className="panel panel-ranking">
            <header className="panel-head">
              <div>
                <h2>Supplier ranking</h2>
                <p className="panel-sub">Each supplier's latest quote, lowest total first</p>
              </div>
              <div className="segmented segmented-small" role="group" aria-label="Ranking view">
                <button type="button" className={rankView === 'race' ? 'active' : ''} onClick={() => setRankView('race')}>Ranking</button>
                <button type="button" className={rankView === 'table' ? 'active' : ''} onClick={() => setRankView('table')}>Quote details</button>
              </div>
            </header>
            {rankView === 'race'
              ? <RankingBoard ranking={ranking} currency={rfq.currency} now={now} highlightSupplierId={supplierId} />
              : <RankingTable ranking={ranking} currency={rfq.currency} now={now} highlightSupplierId={supplierId} />}
          </section>

          {bids.length > 0 && (
            <section className="panel panel-chart">
              <header className="panel-head">
                <div>
                  <h2>Price history</h2>
                  <p className="panel-sub">Each supplier's total over time. Dashed lines are time extensions.</p>
                </div>
              </header>
              <PriceHistory
                bids={bids}
                extensions={extensions}
                currency={rfq.currency}
                endAt={Math.min(now, rfq.currentCloseAt)}
              />
            </section>
          )}

          <section className="panel panel-history">
            <div className="tabs" role="tablist">
              <button type="button" role="tab" aria-selected={logView === 'activity'} className={logView === 'activity' ? 'active' : ''} onClick={() => setLogView('activity')}>
                Activity log
              </button>
              <button type="button" role="tab" aria-selected={logView === 'bids'} className={logView === 'bids' ? 'active' : ''} onClick={() => setLogView('bids')}>
                All bids <span className="count">{bids.length}</span>
              </button>
            </div>
            {logView === 'activity'
              ? <ActivityLog activity={activity} now={now} />
              : <BidHistory bids={bids} extensions={extensions} currency={rfq.currency} now={now} />}
          </section>
        </div>

        <aside className="col-side">
          <section className="panel panel-bid">
            <header className="panel-head">
              <div>
                <h2>Submit a quote</h2>
                <p className="panel-sub">Pick the supplier you are bidding for</p>
              </div>
            </header>
            <BidForm
              rfq={rfq}
              ranking={ranking}
              suppliers={invitedSuppliers}
              now={now}
              supplierId={supplierId}
              onSupplierChange={setSupplierId}
              onPlaced={handlePlaced}
            />
          </section>

          <section className="panel panel-settings">
            <header className="panel-head"><h2>Auction rules</h2></header>
            <dl className="facts">
              {rfq.isBritishAuction ? (
                <>
                  <dt>Trigger window (X)</dt><dd>{rfq.triggerWindowMinutes} min</dd>
                  <dt>Extension (Y)</dt><dd>{rfq.extensionMinutes} min</dd>
                  <dt>Extend on</dt><dd>{triggerLabel(rfq.triggerType)}</dd>
                </>
              ) : (
                <><dt>Type</dt><dd>Standard RFQ, no extensions</dd></>
              )}
              <dt>Bid start</dt><dd>{smartTime(rfq.bidStartAt, now)}</dd>
              <dt>Planned close</dt><dd>{smartTime(rfq.bidCloseAt, now)}</dd>
              <dt>Current close</dt><dd>{smartTime(rfq.currentCloseAt, now)}</dd>
              {rfq.isBritishAuction && <><dt>Forced close</dt><dd>{smartTime(rfq.forcedCloseAt, now)}</dd></>}
              <dt>Currency</dt><dd>{rfq.currency}</dd>
            </dl>
            {rfq.cargoDetails && (
              <>
                <h3 className="facts-heading">Cargo</h3>
                <p className="small">{rfq.cargoDetails}</p>
              </>
            )}
            <h3 className="facts-heading">Invited suppliers</h3>
            <ul className="invite-list">
              {invitedSuppliers.map((s) => {
                const row = ranking.find((r) => r.supplierId === s.id);
                return (
                  <li key={s.id}>
                    <span>{s.name}</span>
                    {row ? <span className={`rank rank-${Math.min(row.rank, 4)}`}>L{row.rank}</span> : <span className="muted small">no bid</span>}
                  </li>
                );
              })}
            </ul>
          </section>
        </aside>
      </div>
    </>
  );
}

function DetailsSkeleton() {
  return (
    <>
      <Skeleton className="sk-title" />
      <div className="hero"><Skeleton className="sk-hero" /><Skeleton className="sk-hero" /></div>
      <Skeleton className="sk-panel" />
    </>
  );
}
