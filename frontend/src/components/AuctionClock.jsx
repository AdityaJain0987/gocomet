import { smartTime } from '../lib/format.js';

const MIN = 60000;

function parts(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return {
    d: Math.floor(total / 86400),
    h: Math.floor((total % 86400) / 3600),
    m: Math.floor((total % 3600) / 60),
    s: total % 60,
  };
}

// One digit group. The key changes with the value, so the digit replays its tick animation.
function Unit({ value, label }) {
  const text = String(value).padStart(2, '0');
  return (
    <div className="cd-unit">
      <span className="cd-digits">
        {text.split('').map((ch, i) => (
          <span key={`${i}-${ch}`} className="cd-digit">{ch}</span>
        ))}
      </span>
      <span className="cd-label">{label}</span>
    </div>
  );
}

export function Countdown({ ms }) {
  const p = parts(ms);
  return (
    <div className="cd" role="timer" aria-live="off">
      {p.d > 0 && <Unit value={p.d} label="days" />}
      <Unit value={p.h} label="hrs" />
      <Unit value={p.m} label="min" />
      <Unit value={p.s} label="sec" />
    </div>
  );
}

// The countdown card on the details page.
export default function AuctionClock({ rfq, now }) {
  const { status } = rfq;
  const inWindow = status === 'ACTIVE' && rfq.isBritishAuction && now >= rfq.currentCloseAt - rfq.triggerWindowMinutes * MIN;
  const atLimit = rfq.currentCloseAt >= rfq.forcedCloseAt;

  let label;
  let note = null;
  if (status === 'UPCOMING') {
    label = 'Bidding opens in';
    note = `Opens at ${smartTime(rfq.bidStartAt, now)}`;
  } else if (status === 'ACTIVE') {
    label = inWindow ? 'Extension window · closes in' : 'Bidding closes in';
    if (!rfq.isBritishAuction) note = 'Standard RFQ. No extensions.';
    else if (inWindow) note = atLimit ? 'At the forced close limit. No more extensions.' : `A qualifying bid adds ${rfq.extensionMinutes} min, up to ${smartTime(rfq.forcedCloseAt, now)}.`;
    else note = `Extension window opens at ${smartTime(rfq.currentCloseAt - rfq.triggerWindowMinutes * MIN, now)}`;
  } else {
    label = status === 'FORCE_CLOSED' ? 'Force closed' : 'Closed';
  }

  return (
    <section className={`clock clock-${status.toLowerCase()} ${inWindow ? 'clock-window' : ''}`} aria-label="Auction time">
      <div className="clock-label">
        {status === 'ACTIVE' && <span className="live-dot" aria-hidden="true" />}
        {label}
      </div>
      {status === 'ACTIVE' || status === 'UPCOMING' ? (
        <Countdown ms={(status === 'UPCOMING' ? rfq.bidStartAt : rfq.currentCloseAt) - now} />
      ) : (
        <div className="clock-ended">
          <span>{smartTime(rfq.currentCloseAt, now)}</span>
          <small>{status === 'FORCE_CLOSED' ? 'Reached the forced close time' : 'Ended normally'}</small>
        </div>
      )}
      {note && <p className="clock-note">{note}</p>}
    </section>
  );
}

// Start → planned close → current close → forced close, with a mark for every extension.
export function AuctionTimeline({ rfq, extensions, now }) {
  const start = rfq.bidStartAt;
  const end = rfq.forcedCloseAt;
  const pct = (t) => Math.min(100, Math.max(0, ((t - start) / (end - start)) * 100));
  const windowStart = rfq.currentCloseAt - (rfq.triggerWindowMinutes ?? 0) * MIN;
  const showNow = now > start && now < end;

  return (
    <div className="tl" aria-label="Auction timeline">
      <div className="tl-track">
        <div className="tl-elapsed" style={{ width: `${pct(Math.min(now, rfq.currentCloseAt))}%` }} />
        <div className="tl-ext" style={{ left: `${pct(rfq.bidCloseAt)}%`, width: `${pct(rfq.currentCloseAt) - pct(rfq.bidCloseAt)}%` }} />
        {rfq.isBritishAuction && (
          <div className="tl-window" style={{ left: `${pct(windowStart)}%`, width: `${pct(rfq.currentCloseAt) - pct(windowStart)}%` }} title="Trigger window" />
        )}
        <span className="tl-mark tl-mark-close" style={{ left: `${pct(rfq.bidCloseAt)}%` }} title={`Planned close ${smartTime(rfq.bidCloseAt, now)}`} />
        {extensions.map((ext, i) => (
          <span key={ext.id} className="tl-mark tl-mark-ext" style={{ left: `${pct(ext.newCloseAt)}%` }} title={`Extension ${i + 1}: ${smartTime(ext.previousCloseAt, now)} → ${smartTime(ext.newCloseAt, now)}`} />
        ))}
        {showNow && <span className="tl-now" style={{ left: `${pct(now)}%` }} title="Now" />}
      </div>
      <div className="tl-labels">
        <span><b>Start</b>{smartTime(rfq.bidStartAt, now)}</span>
        <span><b>Planned close</b>{smartTime(rfq.bidCloseAt, now)}</span>
        <span className="tl-label-current"><b>Current close</b>{smartTime(rfq.currentCloseAt, now)}</span>
        <span className="tl-label-forced"><b>Forced close</b>{smartTime(rfq.forcedCloseAt, now)}</span>
      </div>
    </div>
  );
}
