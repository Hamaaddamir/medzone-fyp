/**
 * Daily profit trend, drawn as a hand-rolled SVG line chart.
 *
 * Deliberately not a charting library: no chart library exists anywhere in
 * this app (checked package.json and every other dashboard), and one line
 * chart does not justify adding one (recharts alone is ~500KB before its d3
 * peers). Everything here is plain SVG, so it costs nothing at runtime and
 * nothing at install.
 *
 * Handles negative days properly — the line dips below the zero baseline
 * for a loss-making day rather than being clamped to zero, and that day's
 * point is marked red, because "we lost money on Tuesday" is precisely the
 * thing this chart exists to show.
 */
const fmtShort = (n) => {
  const abs = Math.abs(n);
  if (abs >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (abs >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
};

const fmtDay = (iso) => {
  const [, m, d] = iso.split('-');
  return `${d}/${m}`;
};

function ProfitTrendChart({ data = [] }) {
  if (data.length === 0) {
    return <div className="profit-chart-empty">No sales in this period.</div>;
  }

  const W = 760;
  const H = 240;
  const PAD = { top: 16, right: 12, bottom: 34, left: 52 };
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  const values = data.map((d) => d.profit);
  const maxV = Math.max(0, ...values);
  const minV = Math.min(0, ...values);
  // Guard the all-zero case: a zero span would divide by zero and collapse
  // every bar onto the axis.
  const span = maxV - minV || 1;

  const yOf = (v) => PAD.top + ((maxV - v) / span) * plotH;
  const zeroY = yOf(0);

  // A single point sits mid-plot rather than at the left edge, otherwise a
  // one-day range (e.g. "Today") draws a dot flush against the y-axis.
  const slot = plotW / Math.max(1, data.length - 1 || 1);
  const xOf = (i) => (data.length === 1 ? PAD.left + plotW / 2 : PAD.left + i * slot);

  // At most ~12 labels, otherwise they overlap into mush on a month range.
  const labelEvery = Math.max(1, Math.ceil(data.length / 12));

  // Four gridlines across the value range, including zero.
  const ticks = [maxV, maxV - span / 3, maxV - (2 * span) / 3, minV]
    .filter((v, i, arr) => arr.indexOf(v) === i);

  const points = data.map((d, i) => ({ x: xOf(i), y: yOf(d.profit), d }));
  const pathD = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');

  return (
    <div className="profit-chart-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} className="profit-chart" role="img" aria-label="Daily profit trend">
        {ticks.map((v) => (
          <g key={v}>
            <line x1={PAD.left} y1={yOf(v)} x2={W - PAD.right} y2={yOf(v)} className="profit-chart-grid" />
            <text x={PAD.left - 8} y={yOf(v) + 4} textAnchor="end" className="profit-chart-axis">
              {fmtShort(v)}
            </text>
          </g>
        ))}

        {/* Zero baseline, drawn solid so a loss is visibly below the line. */}
        <line x1={PAD.left} y1={zeroY} x2={W - PAD.right} y2={zeroY} className="profit-chart-zero" />

        <path d={pathD} className="profit-line" />

        {points.map(({ x, y, d }, i) => (
          <g key={d.date}>
            <circle cx={x} cy={y} r="3.5" className={d.profit < 0 ? 'profit-dot loss' : 'profit-dot'}>
              <title>{`${d.date}\nRevenue Rs ${d.revenue.toFixed(2)}\nCOGS Rs ${d.cogs.toFixed(2)}\nProfit Rs ${d.profit.toFixed(2)}`}</title>
            </circle>
            {i % labelEvery === 0 && (
              <text x={x} y={H - 12} textAnchor="middle" className="profit-chart-axis">
                {fmtDay(d.date)}
              </text>
            )}
          </g>
        ))}
      </svg>
    </div>
  );
}

export default ProfitTrendChart;
