import { useLayoutEffect, useRef } from 'react';
import { money, shortDate, smartTime } from '../lib/format.js';
import { EmptyState } from './common.jsx';

// Ranked suppliers as a "price race": the bar shows how far each total is above L1.
// When the order changes, rows slide to their new place (FLIP animation).
export default function RankingBoard({ ranking, currency, now, highlightSupplierId }) {
  const rowRefs = useRef(new Map());
  const lastTops = useRef(new Map());
  const lastTotals = useRef(new Map());

  useLayoutEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const [id, el] of rowRefs.current) {
      if (!el) continue;
      const top = el.getBoundingClientRect().top;
      const before = lastTops.current.get(id);
      if (!reduce && before != null && before !== top) {
        el.animate([{ transform: `translateY(${before - top}px)` }, { transform: 'translateY(0)' }], {
          duration: 450, easing: 'cubic-bezier(.2,.8,.2,1)',
        });
      }
      const total = ranking.find((r) => r.supplierId === id)?.totalAmount;
      const prevTotal = lastTotals.current.get(id);
      if (!reduce && prevTotal != null && total != null && total !== prevTotal) {
        el.animate([{ backgroundColor: 'rgba(79, 209, 197, 0.16)' }, { backgroundColor: 'transparent' }], { duration: 1400 });
      }
      lastTops.current.set(id, top);
      lastTotals.current.set(id, total);
    }
  }, [ranking]);

  if (ranking.length === 0) {
    return <EmptyState title="No bids yet">The ranking will appear here once suppliers start bidding.</EmptyState>;
  }

  const l1 = ranking[0].totalAmount;
  const worst = ranking[ranking.length - 1].totalAmount;
  const spread = Math.max(worst - l1, 1);

  return (
    <ol className="race">
      {ranking.map((r) => {
        const gap = r.totalAmount - l1;
        // L1 gets a short bar; others grow with their gap to L1.
        const width = ranking.length === 1 ? 100 : 18 + (gap / spread) * 82;
        return (
          <li
            key={r.supplierId}
            ref={(el) => rowRefs.current.set(r.supplierId, el)}
            className={`race-row ${r.rank === 1 ? 'is-l1' : ''} ${r.supplierId === highlightSupplierId ? 'is-me' : ''}`}
          >
            <span className={`rank rank-${Math.min(r.rank, 4)}`}>L{r.rank}</span>
            <div className="race-main">
              <div className="race-head">
                <span className="race-name">{r.supplierName}</span>
                <span className="race-total">{money(r.totalAmount, currency)}</span>
              </div>
              <div className="race-bar-track">
                <span className="race-bar" style={{ width: `${width}%` }} />
              </div>
              <div className="race-meta">
                <span>{r.carrierName}</span>
                <span>{r.transitDays} d transit</span>
                <span>valid to {shortDate(r.quoteValidUntil)}</span>
                <span>{r.bidCount} bid{r.bidCount > 1 ? 's' : ''} · last {smartTime(r.submittedAt, now)}</span>
                <span className="race-gap">{r.rank === 1 ? 'Lowest price' : `+${money(gap, currency)} vs L1`}</span>
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
