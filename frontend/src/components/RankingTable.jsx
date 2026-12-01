import { money, shortDate, smartTime } from '../lib/format.js';
import { EmptyState } from './common.jsx';

export default function RankingTable({ ranking, currency, now, highlightSupplierId }) {
  if (ranking.length === 0) {
    return <EmptyState title="No bids yet">Rankings will show here once suppliers start bidding.</EmptyState>;
  }
  const l1Total = ranking[0].totalAmount;

  return (
    <div className="table-wrap">
      <table className="table ranking">
        <thead>
          <tr>
            <th>Rank</th>
            <th>Supplier / carrier</th>
            <th className="num">Freight</th>
            <th className="num">Origin</th>
            <th className="num">Destination</th>
            <th className="num">Total</th>
            <th className="num">Transit</th>
            <th>Valid until</th>
            <th>Last bid</th>
          </tr>
        </thead>
        <tbody>
          {ranking.map((r) => (
            <tr key={r.supplierId} className={`${r.rank === 1 ? 'row-l1' : ''} ${r.supplierId === highlightSupplierId ? 'row-me' : ''}`}>
              <td><span className={`rank rank-${Math.min(r.rank, 4)}`}>L{r.rank}</span></td>
              <td className="supplier-cell">
                <span className="strong">{r.supplierName}</span>
                <div className="sub">{r.carrierName}{r.notes ? ` · ${r.notes}` : ''}</div>
              </td>
              <td className="num">{money(r.freightCharges, currency)}</td>
              <td className="num">{money(r.originCharges, currency)}</td>
              <td className="num">{money(r.destinationCharges, currency)}</td>
              <td className="num">
                <span className="strong">{money(r.totalAmount, currency)}</span>
                <div className="sub nowrap">{r.rank === 1 ? 'lowest' : `+${money(r.totalAmount - l1Total, currency)}`}</div>
              </td>
              <td className="num">{r.transitDays} d</td>
              <td className="nowrap">{shortDate(r.quoteValidUntil)}</td>
              <td className="nowrap">
                {smartTime(r.submittedAt, now)}
                <div className="sub">{r.bidCount} bid{r.bidCount > 1 ? 's' : ''}</div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function BidHistory({ bids, extensions, currency, now }) {
  if (bids.length === 0) return <EmptyState title="No bids yet" />;
  const extendedBy = new Map(extensions.map((e) => [e.bidId, e]));

  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Time</th>
            <th>Supplier</th>
            <th>Carrier</th>
            <th className="num">Freight / Origin / Dest.</th>
            <th className="num">Total</th>
            <th>Rank after bid</th>
            <th>Effect</th>
          </tr>
        </thead>
        <tbody>
          {bids.map((b) => {
            const ext = extendedBy.get(b.bidId);
            return (
              <tr key={b.bidId}>
                <td className="nowrap mono-time">{smartTime(b.submittedAt, now)}</td>
                <td>{b.supplierName}</td>
                <td>{b.carrierName}</td>
                <td className="num muted nowrap">
                  {money(b.freightCharges, currency)} / {money(b.originCharges, currency)} / {money(b.destinationCharges, currency)}
                </td>
                <td className="num strong">{money(b.totalAmount, currency)}</td>
                <td>{b.rankAfterBid ? `L${b.rankAfterBid}` : '—'}</td>
                <td>{ext ? <span className="tag tag-ext">Extended to {smartTime(ext.newCloseAt, now)}</span> : <span className="muted">—</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
