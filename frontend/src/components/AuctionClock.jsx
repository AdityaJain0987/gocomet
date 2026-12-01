import { countdown, smartTime } from '../lib/format.js';

// Big countdown plus a bar showing start, original close, current close and forced close.
export default function AuctionClock({ rfq, now }) {
  const { status } = rfq;
  let label;
  let value;
  if (status === 'UPCOMING') {
    label = 'Bidding opens in';
    value = countdown(rfq.bidStartAt - now);
  } else if (status === 'ACTIVE') {
    label = 'Bidding closes in';
    value = countdown(rfq.currentCloseAt - now);
  } else {
    label = status === 'FORCE_CLOSED' ? 'Force closed at' : 'Closed at';
    value = smartTime(rfq.currentCloseAt, now);
  }

  const inWindow = status === 'ACTIVE' && rfq.isBritishAuction && now >= rfq.currentCloseAt - rfq.triggerWindowMinutes * 60000;
  const roomLeft = rfq.forcedCloseAt - rfq.currentCloseAt;

  return (
    <div className={`clock clock-${status.toLowerCase()} ${inWindow ? 'clock-window' : ''}`}>
      <div className="clock-label">{label}</div>
      <div className="clock-value">{value}</div>
      {status === 'ACTIVE' && rfq.isBritishAuction && (
        <div className="clock-note">
          {inWindow
            ? roomLeft > 0
              ? `In the last ${rfq.triggerWindowMinutes} min. A qualifying bid adds ${rfq.extensionMinutes} min.`
              : 'At the forced close limit. No more extensions.'
            : `Extension window opens at ${smartTime(rfq.currentCloseAt - rfq.triggerWindowMinutes * 60000, now)}`}
        </div>
      )}
      {rfq.isBritishAuction && <TimeBar rfq={rfq} now={now} />}
    </div>
  );
}

function TimeBar({ rfq, now }) {
  const start = rfq.bidStartAt;
  const end = rfq.forcedCloseAt;
  const pct = (t) => `${Math.min(100, Math.max(0, ((t - start) / (end - start)) * 100))}%`;
  const showNow = now > start && now < end;

  return (
    <div className="timebar" aria-label="Auction timeline">
      <div className="timebar-track">
        <div className="timebar-base" style={{ width: pct(rfq.bidCloseAt) }} />
        <div className="timebar-ext" style={{ left: pct(rfq.bidCloseAt), width: `calc(${pct(rfq.currentCloseAt)} - ${pct(rfq.bidCloseAt)})` }} />
        {showNow && <div className="timebar-now" style={{ left: pct(now) }} title="Now" />}
      </div>
      <div className="timebar-legend">
        <span><i className="dot dot-base" />Start {smartTime(rfq.bidStartAt, now)}</span>
        <span><i className="dot dot-base" />Planned close {smartTime(rfq.bidCloseAt, now)}</span>
        <span><i className="dot dot-ext" />Current close {smartTime(rfq.currentCloseAt, now)}</span>
        <span><i className="dot dot-forced" />Forced close {smartTime(rfq.forcedCloseAt, now)}</span>
      </div>
    </div>
  );
}
