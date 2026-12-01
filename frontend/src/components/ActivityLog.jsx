import { useState } from 'react';
import { smartTime, timeOnly } from '../lib/format.js';
import { EmptyState } from './common.jsx';

export const EVENT_LABELS = {
  RFQ_CREATED: 'RFQ created',
  BID_SUBMITTED: 'Bid submitted',
  TIME_EXTENDED: 'Time extended',
  EXTENSION_LIMIT_REACHED: 'Not extended (forced close limit)',
  AUCTION_CLOSED: 'Auction closed',
  AUCTION_FORCE_CLOSED: 'Auction force closed',
};

const FILTERS = [
  ['all', 'All', () => true],
  ['bids', 'Bids', (e) => e.eventType === 'BID_SUBMITTED'],
  ['extensions', 'Extensions', (e) => e.eventType === 'TIME_EXTENDED' || e.eventType === 'EXTENSION_LIMIT_REACHED'],
];

export default function ActivityLog({ activity, now }) {
  const [filter, setFilter] = useState('all');
  const test = FILTERS.find(([key]) => key === filter)[2];
  const shown = activity.filter(test);

  return (
    <div>
      <div className="segmented segmented-small" role="group" aria-label="Filter activity">
        {FILTERS.map(([key, label]) => (
          <button key={key} type="button" className={filter === key ? 'active' : ''} onClick={() => setFilter(key)}>
            {label}
            <span className="count">{activity.filter(FILTERS.find(([k]) => k === key)[2]).length}</span>
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <EmptyState title="Nothing here yet" />
      ) : (
        <ol className="timeline">
          {shown.map((e) => (
            <li key={e.id} className={`timeline-item ev-${e.eventType.toLowerCase()}`}>
              <time className="timeline-time" title={new Date(e.createdAt).toLocaleString()}>
                {smartTime(e.createdAt, now)}
                <span className="sec">{timeOnly(e.createdAt, true).slice(-3)}</span>
              </time>
              <div className="timeline-body">
                <div className="timeline-type">{EVENT_LABELS[e.eventType] ?? e.eventType}</div>
                {e.extension ? (
                  <>
                    <div className="ext-change">
                      Close time <s>{smartTime(e.extension.previousCloseAt, now)}</s> → <strong>{smartTime(e.extension.newCloseAt, now)}</strong>
                      {e.extension.cappedAtForced && <span className="tag tag-warn">capped at forced close</span>}
                    </div>
                    <div className="timeline-text">Reason: {e.extension.reason}</div>
                  </>
                ) : (
                  <div className="timeline-text">{e.message}</div>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
