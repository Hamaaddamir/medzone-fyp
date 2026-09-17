/**
 * Daily profit trend, drawn as hand-rolled SVG.
 *
 * Deliberately not a charting library: package.json carries no chart
 * dependency, and a single bar chart does not justify adding one (recharts
 * alone is ~500KB before its d3 peers). Everything here is plain SVG, so it
 * costs nothing at runtime and nothing at install.
 *
 * Handles negative days properly — a loss-making day draws DOWN from a zero
 * baseline rather than being clamped to zero, because "we lost money on
 * Tuesday" is precisely the thing this chart exists to show.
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

  const slot = plotW / data.length;
  const barW = Math.max(2, Math.min(38, slot * 0.62));

  // At most ~12 labels, otherwise they overlap into mush on a month range.
  const labelEvery = Math.ceil(data.length / 12);

  // Four gridlines across the value range, including zero.
  const ticks = [maxV, maxV - span / 3, maxV - (2 * span) / 3, minV]
    .filter((v, i, arr) => arr.indexOf(v) === i);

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

        {data.map((d, i) => {
          const x = PAD.left + i * slot + (slot - barW) / 2;
          const y = d.profit >= 0 ? yOf(d.profit) : zeroY;
          const h = Math.max(1, Math.abs(yOf(d.profit) - zeroY));
          return (
            <g key={d.date}>
              <rect
                x={x}
                y={y}
                width={barW}
                height={h}
                rx="2"
                className={d.profit < 0 ? 'profit-bar loss' : 'profit-bar'}
              >
                <title>{`${d.date}\nRevenue Rs ${d.revenue.toFixed(2)}\nCOGS Rs ${d.cogs.toFixed(2)}\nProfit Rs ${d.profit.toFixed(2)}`}</title>
              </rect>
              {i % labelEvery === 0 && (
                <text x={x + barW / 2} y={H - 12} textAnchor="middle" className="profit-chart-axis">
                  {fmtDay(d.date)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export default ProfitTrendChart;
