import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { usePolling, useServerNow } from '../lib/hooks.js';
import { dateOnly, smartTime, triggerLabel } from '../lib/format.js';
import { EmptyState, ErrorBox, Loading, StatusBadge } from '../components/common.jsx';
import AuctionClock from '../components/AuctionClock.jsx';
import RankingTable, { BidHistory } from '../components/RankingTable.jsx';
import BidForm from '../components/BidForm.jsx';
import ActivityLog from '../components/ActivityLog.jsx';

export default function AuctionDetails() {
  const { id } = useParams();
  const now = useServerNow();
  const [tab, setTab] = useState('activity');
  const [supplierId, setSupplierId] = useState(null);
  const { data, error, loading, reload, setData } = usePolling(() => api.rfq(id), 3000, [id]);

  // Reload right when the countdown hits zero instead of waiting for the next poll.
  const rfq = data?.rfq;
  const reloadedFor = useRef(null);
  useEffect(() => {
    if (!rfq) return;
    const boundary = rfq.status === 'UPCOMING' ? rfq.bidStartAt : rfq.status === 'ACTIVE' ? rfq.currentCloseAt : null;
    if (boundary && now >= boundary && reloadedFor.current !== boundary) {
      reloadedFor.current = boundary;
      reload();
    }
  }, [now, rfq, reload]);

  if (loading && !data) return <Loading text="Loading auction…" />;
  if (!data) {
    if (error?.status === 404) {
      return (
        <EmptyState title="This RFQ does not exist">
          <Link to="/auctions">Back to all auctions</Link>
        </EmptyState>
      );
    }
    return <ErrorBox error={error} onRetry={reload} />;
  }

  const { ranking, bids, extensions, activity, invitedSuppliers } = data;

  function handlePlaced(result) {
    // Show the new ranking straight away, then fetch the full details.
    setData((d) => ({ ...d, ranking: result.ranking, rfq: { ...d.rfq, ...result.rfq } }));
    reload();
  }

  return (
    <>
      <div className="crumbs">
        <Link to="/auctions">Auctions</Link> / {rfq.referenceId}
      </div>

      <div className="detail-head">
        <div className="detail-title">
          <div className="detail-title-row">
            <h1>{rfq.referenceId}</h1>
            <StatusBadge status={rfq.status} />
            {!rfq.isBritishAuction && <span className="tag">Standard RFQ</span>}
          </div>
          <p className="detail-name">{rfq.name}</p>
          <p className="muted">
            {rfq.origin} → {rfq.destination} · Pickup {dateOnly(rfq.pickupDate)}
          </p>
        </div>
        <AuctionClock rfq={rfq} now={now} />
      </div>

      <ErrorBox error={error} onRetry={reload} />

      <div className="grid-detail detail-panels">
        <div className="col-main">
          <section className="panel panel-ranking">
            <div className="panel-head">
              <h2>Supplier ranking</h2>
              <span className="muted small">Sorted by total price, lowest first</span>
            </div>
            <RankingTable ranking={ranking} currency={rfq.currency} now={now} highlightSupplierId={supplierId} />
          </section>

          <section className="panel panel-history">
            <div className="tabs" role="tablist">
              <button type="button" role="tab" aria-selected={tab === 'activity'} className={tab === 'activity' ? 'active' : ''} onClick={() => setTab('activity')}>
                Activity log
              </button>
              <button type="button" role="tab" aria-selected={tab === 'bids'} className={tab === 'bids' ? 'active' : ''} onClick={() => setTab('bids')}>
                All bids <span className="count">{bids.length}</span>
              </button>
            </div>
            {tab === 'activity'
              ? <ActivityLog activity={activity} now={now} />
              : <BidHistory bids={bids} extensions={extensions} currency={rfq.currency} now={now} />}
          </section>
        </div>

        <aside className="col-side">
          <section className="panel panel-bid">
            <div className="panel-head">
              <h2>Submit a quote</h2>
            </div>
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
            <div className="panel-head">
              <h2>Auction settings</h2>
            </div>
            <dl className="facts">
              {rfq.isBritishAuction ? (
                <>
                  <dt>Trigger window (X)</dt>
                  <dd>{rfq.triggerWindowMinutes} min</dd>
                  <dt>Extension (Y)</dt>
                  <dd>{rfq.extensionMinutes} min</dd>
                  <dt>Extend on</dt>
                  <dd>{triggerLabel(rfq.triggerType)}</dd>
                  <dt>Extensions so far</dt>
                  <dd>{rfq.extensionCount}</dd>
                </>
              ) : (
                <>
                  <dt>Type</dt>
                  <dd>Standard RFQ, no extensions</dd>
                </>
              )}
              <dt>Bid start</dt>
              <dd>{smartTime(rfq.bidStartAt, now)}</dd>
              <dt>Planned close</dt>
              <dd>{smartTime(rfq.bidCloseAt, now)}</dd>
              <dt>Current close</dt>
              <dd>{smartTime(rfq.currentCloseAt, now)}</dd>
              {rfq.isBritishAuction && (
                <>
                  <dt>Forced close</dt>
                  <dd>{smartTime(rfq.forcedCloseAt, now)}</dd>
                </>
              )}
              <dt>Currency</dt>
              <dd>{rfq.currency}</dd>
            </dl>
            {rfq.cargoDetails && (
              <>
                <h3 className="facts-heading">Cargo</h3>
                <p className="small">{rfq.cargoDetails}</p>
              </>
            )}
            <h3 className="facts-heading">Invited suppliers ({invitedSuppliers.length})</h3>
            <ul className="plain-list small">
              {invitedSuppliers.map((s) => (
                <li key={s.id}>
                  {s.name}
                  {!ranking.some((r) => r.supplierId === s.id) && <span className="muted"> · no bid yet</span>}
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
    </>
  );
}
