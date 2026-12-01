import { useState } from 'react';
import { smartTime } from '../lib/format.js';
import { EmptyState } from './common.jsx';
import Icon from './Icon.jsx';

export const EVENT_LABELS = {
  RFQ_CREATED: 'RFQ created',
  BID_SUBMITTED: 'Bid submitted',
  TIME_EXTENDED: 'Time extended',
  EXTENSION_LIMIT_REACHED: 'Not extended · forced close limit',
  AUCTION_CLOSED: 'Auction closed',
  AUCTION_FORCE_CLOSED: 'Auction force closed',
};

export const EVENT_ICONS = {
  RFQ_CREATED: 'doc',
  BID_SUBMITTED: 'gavel',
  TIME_EXTENDED: 'clock',
  EXTENSION_LIMIT_REACHED: 'alert',
  AUCTION_CLOSED: 'flag',
  AUCTION_FORCE_CLOSED: 'flag',
};

const FILTERS = [
  ['all', 'All', () => true],
  ['bids', 'Bids', (e) => e.eventType === 'BID_SUBMITTED'],
  ['extensions', 'Extensions', (e) => e.eventType === 'TIME_EXTENDED' || e.eventType === 'EXTENSION_LIMIT_REACHED'],
];

export default function ActivityLog({ activity, now }) {
  const [filter, setFilter] = useState('all');
  const shown = activity.filter(FILTERS.find(([key]) => key === filter)[2]);

  return (
    <div>
      <div className="segmented segmented-small" role="group" aria-label="Filter activity">
        {FILTERS.map(([key, label, test]) => (
          <button key={key} type="button" className={filter === key ? 'active' : ''} onClick={() => setFilter(key)}>
            {label}
            <span className="count">{activity.filter(test).length}</span>
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <EmptyState title="Nothing here yet" />
      ) : (
        <ol className="feed-timeline">
          {shown.map((e) => (
            <li key={e.id} className={`ft-item ev-${e.eventType.toLowerCase()}`}>
              <span className="ft-icon"><Icon name={EVENT_ICONS[e.eventType]} size={14} /></span>
              <div className="ft-body">
                <div className="ft-head">
                  <span className="ft-type">{EVENT_LABELS[e.eventType] ?? e.eventType}</span>
                  <time className="ft-time" title={new Date(e.createdAt).toLocaleString()}>
                    {smartTime(e.createdAt, now)}:{String(new Date(e.createdAt).getSeconds()).padStart(2, '0')}
                  </time>
                </div>
                {e.extension ? (
                  <>
                    <div className="ext-change">
                      <span className="ext-old">{smartTime(e.extension.previousCloseAt, now)}</span>
                      <Icon name="arrowRight" size={13} />
                      <span className="ext-new">{smartTime(e.extension.newCloseAt, now)}</span>
                      {e.extension.cappedAtForced && <span className="tag tag-warn">capped at forced close</span>}
                    </div>
                    <p className="ft-text"><span className="muted">Reason:</span> {e.extension.reason}</p>
                  </>
                ) : (
                  <p className="ft-text">{e.message}</p>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
