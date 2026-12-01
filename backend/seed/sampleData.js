// Sample data for demos. Kept separate from the app code.
//
// Each RFQ is described relative to its original close time ("anchor").
// All times below are minutes from that anchor. Bids are replayed through the
// real bidding service with a fake clock, so every rank change and extension in
// the demo data comes from the actual auction logic.

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export const suppliers = [
  { code: 'DHLGF', name: 'DHL Global Forwarding', contactEmail: 'airfreight.bom@dhl-gf.example' },
  { code: 'KN', name: 'Kuehne+Nagel', contactEmail: 'rfq.india@kn.example' },
  { code: 'DBS', name: 'DB Schenker', contactEmail: 'tenders@dbschenker.example' },
  { code: 'EXPD', name: 'Expeditors', contactEmail: 'quotes.del@expeditors.example' },
  { code: 'DSV', name: 'DSV Air & Sea', contactEmail: 'air.maa@dsv.example' },
  { code: 'CEVA', name: 'CEVA Logistics', contactEmail: 'bids@ceva.example' },
  { code: 'AGIL', name: 'Agility Logistics', contactEmail: 'pricing@agility.example' },
  { code: 'ALLC', name: 'Allcargo Logistics', contactEmail: 'airexport@allcargo.example' },
];

// bid: [minutesFromAnchor, supplierCode, carrierName, freight, origin, destination, transitDays, notes?]
// Amounts are in currency units. Each supplier's bids must go down over time.
export function buildScenarios(now) {
  const roundedNow = Math.floor(now / MIN) * MIN;

  const scenarios = [
    {
      // Closed 6 days ago. Two rank-change extensions, then a late bid that did not change ranks.
      anchor: roundedNow - 6 * DAY,
      rfq: {
        referenceId: 'RFQ-2026-1010',
        name: 'Mobile phone components, 2,200 kg',
        origin: 'Hong Kong (HKG)',
        destination: 'Bengaluru (BLR)',
        cargoDetails: '96 cartons, general cargo, lithium batteries packed with equipment (PI 966)',
        currency: 'USD',
        startMin: -240, forcedMin: 40, pickupDays: 3,
        isBritishAuction: true, triggerWindowMinutes: 10, extensionMinutes: 5, triggerType: 'ANY_RANK_CHANGE',
        invite: ['DHLGF', 'EXPD', 'ALLC', 'CEVA'],
      },
      bids: [
        [-200, 'DHLGF', 'Cathay Cargo', 7500, 380, 320, 2],
        [-180, 'EXPD', 'Singapore Airlines Cargo', 7400, 400, 330, 3],
        [-150, 'ALLC', 'Air India Cargo', 7600, 350, 300, 2],
        [-6, 'ALLC', 'Air India Cargo', 7300, 350, 300, 2, 'Direct flight, no transhipment'],
        [3, 'DHLGF', 'Cathay Cargo', 7250, 380, 300, 2],
        [7, 'EXPD', 'Singapore Airlines Cargo', 7380, 400, 330, 3],
      ],
    },
    {
      // Standard RFQ (no British auction), closed 5 days ago.
      anchor: roundedNow - 5 * DAY,
      rfq: {
        referenceId: 'RFQ-2026-1009',
        name: 'Spare engine parts, 1,400 kg',
        origin: 'Mumbai (BOM)',
        destination: 'Amsterdam (AMS)',
        cargoDetails: '6 crates, AOG priority not required',
        currency: 'USD',
        startMin: -240, pickupDays: 2,
        isBritishAuction: false,
        invite: ['KN', 'EXPD', 'DSV'],
      },
      bids: [
        [-200, 'KN', 'Air France KLM Cargo', 4300, 260, 310, 2],
        [-150, 'EXPD', 'Emirates SkyCargo', 4250, 240, 300, 3],
        [-90, 'DSV', 'Etihad Cargo', 4400, 230, 290, 3],
      ],
    },
    {
      // Standard RFQ, closed 4 days ago.
      anchor: roundedNow - 4 * DAY,
      rfq: {
        referenceId: 'RFQ-2026-1008',
        name: 'Office IT equipment, 900 kg',
        origin: 'Delhi (DEL)',
        destination: 'Singapore (SIN)',
        cargoDetails: 'Laptops and monitors, 14 pallets, high value',
        currency: 'USD',
        startMin: -240, pickupDays: 2,
        isBritishAuction: false,
        invite: ['DHLGF', 'CEVA', 'DBS'],
      },
      bids: [
        [-200, 'DHLGF', 'Singapore Airlines Cargo', 1850, 160, 190, 1],
        [-170, 'CEVA', 'Air India Cargo', 1800, 150, 200, 2],
        [-120, 'DBS', 'Singapore Airlines Cargo', 1900, 140, 180, 1],
        [-30, 'DHLGF', 'Singapore Airlines Cargo', 1780, 160, 190, 1],
      ],
    },
    {
      // Closed 3 days ago with no extension: the rank changes happened before the window.
      anchor: roundedNow - 3 * DAY,
      rfq: {
        referenceId: 'RFQ-2026-1007',
        name: 'Textile machinery, 5,000 kg',
        origin: 'Ahmedabad (AMD)',
        destination: 'Istanbul (IST)',
        cargoDetails: 'Out of gauge on one piece (2.9 m), main deck required',
        currency: 'USD',
        startMin: -240, forcedMin: 30, pickupDays: 4,
        isBritishAuction: true, triggerWindowMinutes: 10, extensionMinutes: 5, triggerType: 'ANY_RANK_CHANGE',
        invite: ['DSV', 'EXPD', 'KN'],
      },
      bids: [
        [-220, 'DSV', 'Turkish Cargo', 11200, 450, 520, 2],
        [-180, 'EXPD', 'Qatar Airways Cargo', 11000, 430, 540, 3],
        [-120, 'DSV', 'Turkish Cargo', 10900, 450, 500, 2],
        [-60, 'KN', 'Emirates SkyCargo', 11100, 440, 510, 3],
      ],
    },
    {
      // Closed 2 days ago after one L1-change extension.
      anchor: roundedNow - 2 * DAY,
      rfq: {
        referenceId: 'RFQ-2026-1006',
        name: 'Chilled seafood, 1,600 kg',
        origin: 'Kochi (COK)',
        destination: 'London Heathrow (LHR)',
        cargoDetails: 'Perishable, 0-4 °C, 40 insulated boxes',
        currency: 'USD',
        startMin: -300, forcedMin: 30, pickupDays: 1,
        isBritishAuction: true, triggerWindowMinutes: 10, extensionMinutes: 5, triggerType: 'L1_CHANGE',
        invite: ['AGIL', 'ALLC', 'CEVA'],
      },
      bids: [
        [-250, 'AGIL', 'Qatar Airways Cargo', 6100, 300, 450, 2],
        [-200, 'ALLC', 'Air India Cargo', 6000, 280, 430, 1],
        [-150, 'CEVA', 'Etihad Cargo', 6200, 290, 440, 2],
        [-8, 'AGIL', 'Qatar Airways Cargo', 5900, 300, 420, 2],
        [2, 'CEVA', 'Etihad Cargo', 6050, 290, 420, 2],
      ],
    },
    {
      // Closed yesterday. Bids kept coming in the window until the forced close time was reached.
      anchor: roundedNow - 1 * DAY,
      rfq: {
        referenceId: 'RFQ-2026-1005',
        name: 'Packaging machinery parts, 4,100 kg',
        origin: 'Frankfurt (FRA)',
        destination: 'Mumbai (BOM)',
        cargoDetails: '8 skids, stackable, dims available on request',
        currency: 'USD',
        startMin: -240, forcedMin: 25, pickupDays: 3,
        isBritishAuction: true, triggerWindowMinutes: 10, extensionMinutes: 10, triggerType: 'BID_RECEIVED',
        invite: ['DHLGF', 'DBS', 'KN'],
      },
      bids: [
        [-200, 'DHLGF', 'Lufthansa Cargo', 9900, 520, 310, 2],
        [-150, 'DBS', 'Lufthansa Cargo', 9800, 500, 300, 2],
        [-90, 'KN', 'Emirates SkyCargo', 9750, 480, 320, 3],
        [-5, 'DHLGF', 'Lufthansa Cargo', 9600, 520, 310, 2],
        [4, 'DBS', 'Lufthansa Cargo', 9500, 500, 300, 2],
        [15, 'KN', 'Emirates SkyCargo', 9450, 480, 320, 3],
        [22, 'DHLGF', 'Lufthansa Cargo', 9380, 520, 300, 2],
      ],
    },
    {
      // Live now. One L1-change extension already happened; closes in about 20 minutes.
      anchor: roundedNow + 10 * MIN,
      rfq: {
        referenceId: 'RFQ-2026-1001',
        name: 'Temperature-controlled pharma, 1,850 kg',
        origin: 'Mumbai (BOM)',
        destination: 'Frankfurt (FRA)',
        cargoDetails: 'Vaccines, 2-8 °C, active containers (Envirotainer RKN), GDP compliant handling',
        currency: 'USD',
        startMin: -120, forcedMin: 50, pickupDays: 2,
        isBritishAuction: true, triggerWindowMinutes: 15, extensionMinutes: 10, triggerType: 'L1_CHANGE',
        invite: ['DHLGF', 'KN', 'DBS', 'CEVA', 'EXPD'],
      },
      bids: [
        [-110, 'DHLGF', 'Lufthansa Cargo', 8450, 420, 390, 2],
        [-100, 'KN', 'Emirates SkyCargo', 8300, 450, 380, 2],
        [-85, 'DBS', 'Qatar Airways Cargo', 8600, 400, 400, 3],
        [-60, 'DHLGF', 'Lufthansa Cargo', 8200, 420, 390, 2],
        [-40, 'CEVA', 'Turkish Cargo', 8500, 380, 360, 3],
        [-13, 'KN', 'Emirates SkyCargo', 8050, 440, 380, 2, 'Includes active container rental'],
        [-11, 'DBS', 'Qatar Airways Cargo', 8400, 400, 390, 3],
      ],
    },
    {
      // Live now, closes in about 3 days (see liveLonger below). No extensions yet.
      anchor: roundedNow + 120 * MIN,
      rfq: {
        referenceId: 'RFQ-2026-1002',
        name: 'Automotive spare parts, 2,400 kg',
        origin: 'Chennai (MAA)',
        destination: 'Dubai (DXB)',
        cargoDetails: '30 cartons on 4 pallets, non-hazardous',
        currency: 'USD',
        startMin: -300, forcedMin: 60, pickupDays: 2,
        isBritishAuction: true, triggerWindowMinutes: 10, extensionMinutes: 5, triggerType: 'ANY_RANK_CHANGE',
        invite: ['AGIL', 'DSV', 'ALLC', 'EXPD'],
      },
      bids: [
        [-280, 'AGIL', 'Emirates SkyCargo', 3900, 210, 260, 1],
        [-260, 'DSV', 'Etihad Cargo', 3800, 230, 250, 2],
        [-230, 'ALLC', 'Air India Cargo', 3750, 180, 240, 1],
        [-200, 'AGIL', 'Emirates SkyCargo', 3700, 210, 240, 1],
        [-170, 'EXPD', 'Qatar Airways Cargo', 3850, 200, 250, 2],
        [-150, 'DSV', 'Etihad Cargo', 3650, 220, 240, 2],
      ],
    },
    {
      // Live now, closes in about 14 days (see liveLonger below). Any bid in the last 10 minutes extends it.
      anchor: roundedNow + 240 * MIN,
      rfq: {
        referenceId: 'RFQ-2026-1003',
        name: 'Ready-made garments, 3,200 kg',
        origin: 'Delhi (DEL)',
        destination: 'New York (JFK)',
        cargoDetails: 'Hanging garments, 18 GOH boxes plus 120 flat cartons',
        currency: 'USD',
        startMin: -270, forcedMin: 120, pickupDays: 3,
        isBritishAuction: true, triggerWindowMinutes: 10, extensionMinutes: 10, triggerType: 'BID_RECEIVED',
        invite: ['KN', 'EXPD', 'CEVA', 'DHLGF'],
      },
      bids: [
        [-260, 'KN', 'Air India Cargo', 9900, 350, 620, 2],
        [-250, 'EXPD', 'Air France KLM Cargo', 9700, 380, 600, 3],
      ],
    },
    {
      // Starts tomorrow.
      anchor: roundedNow + DAY + 3 * HOUR,
      rfq: {
        referenceId: 'RFQ-2026-1004',
        name: 'Consumer electronics, 1,100 kg',
        origin: 'Bengaluru (BLR)',
        destination: 'Singapore (SIN)',
        cargoDetails: 'Smart speakers, 22 pallets, needs secure storage at origin',
        currency: 'USD',
        startMin: -180, forcedMin: 30, pickupDays: 2,
        isBritishAuction: true, triggerWindowMinutes: 5, extensionMinutes: 3, triggerType: 'L1_CHANGE',
        invite: ['DHLGF', 'DBS', 'DSV', 'ALLC'],
      },
      bids: [],
    },
  ];

  // Keep the demo alive for a long time: these auctions close days later than the
  // anchor above, while their past bids stay at the same real times.
  liveLonger(scenarios, 'RFQ-2026-1002', 3 * DAY);
  liveLonger(scenarios, 'RFQ-2026-1003', 14 * DAY);
  return scenarios;
}

// Moves a scenario's close (and forced close) later by `ms` without moving its start or bids.
function liveLonger(scenarios, referenceId, ms) {
  const scenario = scenarios.find((sc) => sc.rfq.referenceId === referenceId);
  const minutes = ms / MIN;
  scenario.anchor += ms;
  scenario.rfq.startMin -= minutes;
  scenario.bids = scenario.bids.map(([minute, ...rest]) => [minute - minutes, ...rest]);
}
