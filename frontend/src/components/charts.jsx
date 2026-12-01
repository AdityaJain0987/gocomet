// Hand-made SVG charts. Every chart has a hover tooltip, quiet axes and a legend
// when it shows more than one series. Colours come from CSS variables (styles.css).
import { useEffect, useMemo, useRef, useState } from 'react';
import { money, timeOnly } from '../lib/format.js';

// Categorical order for series (validated for the dark surface). Never cycled.
export const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)'];

function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!ref.current) return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

function niceMax(value) {
  if (value <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(value));
  const n = value / pow;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return step * pow;
}

function Tooltip({ x, y, width, children }) {
  if (x == null) return null;
  const flip = x > width - 180;
  return (
    <div className="chart-tip" style={{ left: x, top: y, transform: `translate(${flip ? 'calc(-100% - 12px)' : '12px'}, -50%)` }}>
      {children}
    </div>
  );
}

// ---------- Bids per hour (single series, so no legend) ----------
export function ActivityBars({ data, height = 168 }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState(null);
  const pad = { top: 10, right: 4, bottom: 22, left: 28 };
  const innerW = Math.max(0, width - pad.left - pad.right);
  const innerH = height - pad.top - pad.bottom;
  const max = niceMax(Math.max(...data.map((d) => d.count), 4));
  const slot = innerW / data.length;
  const barW = Math.max(2, slot - 2); // 2px surface gap between bars
  const ticks = [0, max / 2, max];
  const total = data.reduce((s, d) => s + d.count, 0);

  return (
    <div className="chart" ref={ref} onMouseLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={`Bids per hour over the last 24 hours, ${total} in total`}>
          {ticks.map((t) => {
            const y = pad.top + innerH - (t / max) * innerH;
            return (
              <g key={t}>
                <line x1={pad.left} x2={width - pad.right} y1={y} y2={y} className="grid" />
                <text x={pad.left - 8} y={y + 3.5} className="axis" textAnchor="end">{t}</text>
              </g>
            );
          })}
          {data.map((d, i) => {
            const h = (d.count / max) * innerH;
            const x = pad.left + i * slot + 1;
            const y = pad.top + innerH - h;
            const active = hover === i;
            return (
              <g key={d.hourStart}>
                {d.count > 0 && (
                  <path
                    d={roundedTopBar(x, y, barW, h, Math.min(4, h, barW / 2))}
                    className={`bar ${hover != null && !active ? 'bar-dim' : ''}`}
                  />
                )}
                <rect
                  x={pad.left + i * slot} y={pad.top} width={slot} height={innerH}
                  fill="transparent"
                  onMouseEnter={() => setHover(i)}
                  onFocus={() => setHover(i)}
                  tabIndex={0}
                  aria-label={`${timeOnly(d.hourStart)}: ${d.count} bids`}
                />
                {i % 6 === 0 && (
                  <text x={x + barW / 2} y={height - 6} className="axis" textAnchor="middle">{timeOnly(d.hourStart)}</text>
                )}
              </g>
            );
          })}
        </svg>
      )}
      {hover != null && (
        <Tooltip x={pad.left + hover * slot + slot / 2} y={pad.top + innerH / 2} width={width}>
          <strong>{data[hover].count} bid{data[hover].count === 1 ? '' : 's'}</strong>
          <span>{timeOnly(data[hover].hourStart)} – {timeOnly(data[hover].hourStart + 3600000)}</span>
        </Tooltip>
      )}
    </div>
  );
}

function roundedTopBar(x, y, w, h, r) {
  if (h <= 0) return '';
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

// ---------- Status donut ----------
export function StatusDonut({ segments, size = 148, onSelect }) {
  const [hover, setHover] = useState(null);
  const total = segments.reduce((s, x) => s + x.value, 0);
  const r = size / 2 - 10;
  const c = 2 * Math.PI * r;
  const gap = total > 0 && segments.filter((s) => s.value > 0).length > 1 ? 3 : 0;
  let offset = 0;

  return (
    <div className="donut-wrap">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`Auctions by status, ${total} total`}>
        <circle cx={size / 2} cy={size / 2} r={r} className="donut-track" />
        {segments.map((seg, i) => {
          if (seg.value === 0) return null;
          const len = (seg.value / total) * c;
          const dash = `${Math.max(0, len - gap)} ${c}`;
          const el = (
            <circle
              key={seg.key}
              cx={size / 2} cy={size / 2} r={r}
              className={`donut-seg ${hover != null && hover !== i ? 'dim' : ''}`}
              stroke={seg.color}
              strokeDasharray={dash}
              strokeDashoffset={-offset}
              transform={`rotate(-90 ${size / 2} ${size / 2})`}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              onClick={() => onSelect?.(seg.key)}
            />
          );
          offset += len;
          return el;
        })}
        <text x="50%" y="48%" textAnchor="middle" className="donut-total">{hover != null ? segments[hover].value : total}</text>
        <text x="50%" y="62%" textAnchor="middle" className="donut-caption">{hover != null ? segments[hover].label : 'auctions'}</text>
      </svg>
      <ul className="legend legend-stack">
        {segments.map((seg, i) => (
          <li key={seg.key}>
            <button
              type="button"
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              onClick={() => onSelect?.(seg.key)}
            >
              <span className="legend-swatch" style={{ background: seg.color }} />
              <span className="legend-label">{seg.label}</span>
              <span className="legend-value">{seg.value}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------- Horizontal bars (one measure, so one hue) ----------
export function HBars({ rows, format = (v) => v, max }) {
  const top = max ?? niceMax(Math.max(...rows.map((r) => r.value ?? 0), 1));
  return (
    <ul className="hbars">
      {rows.map((row) => (
        <li key={row.label}>
          <span className="hbar-label">{row.label}</span>
          <span className="hbar-track">
            {row.value != null && <span className="hbar-fill" style={{ width: `${Math.max(1.5, (row.value / top) * 100)}%` }} />}
          </span>
          <span className="hbar-value">{row.value == null ? '—' : format(row.value)}</span>
        </li>
      ))}
    </ul>
  );
}

// ---------- Price history: each supplier's total over time ----------
// Step lines (a price holds until the supplier bids again), extension markers,
// and a crosshair tooltip that lists every supplier's price at that moment.
export function PriceHistory({ bids, extensions, currency, endAt, height = 240 }) {
  const [ref, width] = useWidth();
  const [hoverX, setHoverX] = useState(null);
  const pad = { top: 14, right: 16, bottom: 24, left: 64 };

  const model = useMemo(() => {
    const sorted = [...bids].sort((a, b) => a.submittedAt - b.submittedAt || a.bidId - b.bidId);
    if (sorted.length === 0) return null;
    // Colour follows the supplier (ordered by id), never their rank.
    const supplierIds = [...new Set(sorted.map((b) => b.supplierId))].sort((a, b) => a - b);
    const series = supplierIds.map((id, i) => ({
      id,
      name: sorted.find((b) => b.supplierId === id).supplierName,
      color: SERIES[i] ?? 'var(--text-3)',
      points: sorted.filter((b) => b.supplierId === id).map((b) => ({ t: b.submittedAt, v: b.totalAmount })),
    }));
    const t0 = sorted[0].submittedAt;
    const t1 = Math.max(endAt, sorted[sorted.length - 1].submittedAt + 60000);
    const values = sorted.map((b) => b.totalAmount);
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    const spread = Math.max(hi - lo, hi * 0.02);
    return { series, t0, t1, vMin: lo - spread * 0.12, vMax: hi + spread * 0.12 };
  }, [bids, endAt]);

  if (!model) return null;
  const innerW = Math.max(0, width - pad.left - pad.right);
  const innerH = height - pad.top - pad.bottom;
  const xOf = (t) => pad.left + ((t - model.t0) / (model.t1 - model.t0)) * innerW;
  const yOf = (v) => pad.top + innerH - ((v - model.vMin) / (model.vMax - model.vMin)) * innerH;
  const tOf = (x) => model.t0 + ((x - pad.left) / innerW) * (model.t1 - model.t0);

  const stepPath = (points) => {
    let d = `M${xOf(points[0].t)},${yOf(points[0].v)}`;
    for (let i = 1; i < points.length; i++) d += ` H${xOf(points[i].t)} V${yOf(points[i].v)}`;
    return `${d} H${xOf(model.t1)}`;
  };
  const priceAt = (s, t) => {
    let v = null;
    for (const p of s.points) if (p.t <= t) v = p.v;
    return v;
  };
  const yTicks = [0, 0.5, 1].map((f) => model.vMin + (model.vMax - model.vMin) * f);
  const xTicks = [0, 0.33, 0.66, 1].map((f) => model.t0 + (model.t1 - model.t0) * f);
  const hoverT = hoverX != null ? tOf(hoverX) : null;
  const directLabels = model.series.length <= 4;

  function handleMove(e) {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.min(Math.max(e.clientX - rect.left, pad.left), pad.left + innerW);
    setHoverX(x);
  }

  return (
    <div>
      <div className="chart" ref={ref}>
        {width > 0 && (
          <svg
            width={width} height={height}
            onMouseMove={handleMove} onMouseLeave={() => setHoverX(null)}
            role="img" aria-label="Each supplier's total price over time"
          >
            {yTicks.map((v) => (
              <g key={v}>
                <line x1={pad.left} x2={width - pad.right} y1={yOf(v)} y2={yOf(v)} className="grid" />
                <text x={pad.left - 8} y={yOf(v) + 3.5} className="axis" textAnchor="end">{money(Math.round(v / 100) * 100, currency).replace(/\.00$/, '')}</text>
              </g>
            ))}
            {xTicks.map((t) => (
              <text key={t} x={xOf(t)} y={height - 6} className="axis" textAnchor="middle">{timeOnly(t)}</text>
            ))}
            {extensions.map((ext) => (
              <g key={ext.id} className="ext-marker">
                <line x1={xOf(ext.createdAt)} x2={xOf(ext.createdAt)} y1={pad.top} y2={pad.top + innerH} />
                <text x={xOf(ext.createdAt) + 4} y={pad.top + 9}>ext</text>
              </g>
            ))}
            {model.series.map((s) => (
              <g key={s.id}>
                <path d={stepPath(s.points)} className="line" stroke={s.color} />
                {s.points.map((p) => (
                  <circle key={p.t} cx={xOf(p.t)} cy={yOf(p.v)} r={3.5} className="line-dot" fill={s.color} />
                ))}
              </g>
            ))}
            {hoverX != null && (
              <g>
                <line x1={hoverX} x2={hoverX} y1={pad.top} y2={pad.top + innerH} className="crosshair" />
                {model.series.map((s) => {
                  const v = priceAt(s, hoverT);
                  return v == null ? null : <circle key={s.id} cx={hoverX} cy={yOf(v)} r={4.5} fill={s.color} className="line-dot" />;
                })}
              </g>
            )}
          </svg>
        )}
        {hoverX != null && (
          <Tooltip x={hoverX} y={pad.top + innerH / 2} width={width}>
            <span className="tip-time">{timeOnly(hoverT, true)}</span>
            {model.series
              .map((s) => ({ s, v: priceAt(s, hoverT) }))
              .filter((r) => r.v != null)
              .sort((a, b) => a.v - b.v)
              .map(({ s, v }) => (
                <span key={s.id} className="tip-row">
                  <i style={{ background: s.color }} />
                  <strong>{money(v, currency)}</strong>
                  <em>{s.name}</em>
                </span>
              ))}
          </Tooltip>
        )}
      </div>
      <ul className="legend">
        {model.series.map((s) => (
          <li key={s.id}>
            <span className="legend-line" style={{ background: s.color }} />
            <span className="legend-label">{s.name}</span>
            {directLabels && <span className="legend-value">{money(s.points[s.points.length - 1].v, currency)}</span>}
          </li>
        ))}
        {extensions.length > 0 && (
          <li><span className="legend-line legend-dash" /><span className="legend-label">Time extension</span></li>
        )}
      </ul>
    </div>
  );
}

// ---------- Sparkline for stat tiles ----------
export function Sparkline({ values, width = 96, height = 28 }) {
  if (values.length < 2) return null;
  const max = Math.max(...values, 1);
  const step = width / (values.length - 1);
  const d = values.map((v, i) => `${i === 0 ? 'M' : 'L'}${(i * step).toFixed(1)},${(height - 2 - (v / max) * (height - 4)).toFixed(1)}`).join(' ');
  return (
    <svg width={width} height={height} className="sparkline" aria-hidden="true">
      <path d={`${d} L${width},${height} L0,${height} Z`} className="spark-area" />
      <path d={d} className="spark-line" />
    </svg>
  );
}
