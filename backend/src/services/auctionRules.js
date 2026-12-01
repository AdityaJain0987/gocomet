// Pure auction rules. Nothing here touches the database, so it is easy to test.

export const TRIGGER_TYPES = ['BID_RECEIVED', 'ANY_RANK_CHANGE', 'L1_CHANGE'];

export const TRIGGER_LABELS = {
  BID_RECEIVED: 'Bid received in last X minutes',
  ANY_RANK_CHANGE: 'Any supplier rank change in last X minutes',
  L1_CHANGE: 'Lowest bidder (L1) change in last X minutes',
};

const MINUTE = 60 * 1000;

// Sorts suppliers' latest bids and gives each one a rank (1 = L1).
// Lower total wins. On a tie, the supplier who reached that price first ranks higher.
export function rankBids(latestBids) {
  return [...latestBids]
    .sort((a, b) => a.totalAmount - b.totalAmount || a.submittedAt - b.submittedAt || a.bidId - b.bidId)
    .map((bid, index) => ({ ...bid, rank: index + 1 }));
}

// UPCOMING -> ACTIVE -> CLOSED or FORCE_CLOSED.
// The close time itself is not part of the auction: at exactly current_close_at bidding is over.
// FORCE_CLOSED means extensions pushed the close all the way to the forced close time.
export function getStatus(rfq, now) {
  if (now < rfq.bidStartAt) return 'UPCOMING';
  if (now < rfq.currentCloseAt) return 'ACTIVE';
  if (rfq.isBritishAuction && rfq.currentCloseAt >= rfq.forcedCloseAt) return 'FORCE_CLOSED';
  return 'CLOSED';
}

// The trigger window is [close - X minutes, close). The start is inclusive.
export function isInTriggerWindow(rfq, now) {
  const windowStart = rfq.currentCloseAt - rfq.triggerWindowMinutes * MINUTE;
  return now >= windowStart && now < rfq.currentCloseAt;
}

// Returns suppliers who had a rank before the bid and have a different rank after it.
// A new supplier joining at the bottom does not change anyone's rank.
export function findRankChanges(before, after) {
  const afterRank = new Map(after.map((row) => [row.supplierId, row.rank]));
  const changes = [];
  for (const row of before) {
    const newRank = afterRank.get(row.supplierId);
    if (newRank !== row.rank) {
      changes.push({ supplierId: row.supplierId, supplierName: row.supplierName, from: row.rank, to: newRank });
    }
  }
  return changes;
}

// Decides whether a bid meets the RFQ's extension trigger.
// Returns { triggered, reason }. The reason is stored in the activity log.
export function evaluateTrigger(triggerType, { before, after, bidderId, bidderName, windowMinutes }) {
  const inWindow = `in the last ${windowMinutes} min`;

  if (triggerType === 'BID_RECEIVED') {
    return { triggered: true, reason: `New bid from ${bidderName} ${inWindow}` };
  }

  if (triggerType === 'ANY_RANK_CHANGE') {
    const changes = findRankChanges(before, after);
    if (changes.length === 0) return { triggered: false, reason: null };

    const oldRank = before.find((r) => r.supplierId === bidderId)?.rank;
    const newRank = after.find((r) => r.supplierId === bidderId)?.rank;
    const bidderMove = oldRank
      ? `${bidderName} moved from L${oldRank} to L${newRank}`
      : `${bidderName} entered at L${newRank}`;
    const othersMoved = changes.filter((c) => c.supplierId !== bidderId).length;
    const othersText = othersMoved > 0 ? `, ${othersMoved} other supplier${othersMoved > 1 ? 's' : ''} moved down` : '';
    return { triggered: true, reason: `Ranking changed ${inWindow}: ${bidderMove}${othersText}` };
  }

  if (triggerType === 'L1_CHANGE') {
    const oldL1 = before[0];
    const newL1 = after[0];
    // The first bid of an auction does not count: there was no L1 to replace.
    if (!oldL1 || oldL1.supplierId === newL1.supplierId) return { triggered: false, reason: null };
    return { triggered: true, reason: `L1 changed from ${oldL1.supplierName} to ${newL1.supplierName} ${inWindow}` };
  }

  throw new Error(`Unknown trigger type: ${triggerType}`);
}

// New close = current close + Y minutes, but never past the forced close.
export function nextCloseTime(rfq) {
  const wanted = rfq.currentCloseAt + rfq.extensionMinutes * MINUTE;
  const newCloseAt = Math.min(wanted, rfq.forcedCloseAt);
  return { newCloseAt, capped: wanted > rfq.forcedCloseAt };
}
