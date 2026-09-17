import { useState, useEffect, useCallback } from 'react';
import analyticsService from '../services/analytics.service';
import ProfitTrendChart from './ProfitTrendChart';
import './pharmacist.css';
import './ProfitDashboard.css';

const money = (n) => `Rs ${Number(n || 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct = (n) => `${Number(n || 0).toFixed(1)}%`;

// Same Week / Month / Year / Custom shape as Billing.jsx's filter. The
// analytics endpoint takes explicit dates rather than a period keyword, so the
// range is resolved here — in LOCAL time, matching how the server buckets days
// (see toLocalBound in routes/analytics.js). Using an ISO/UTC date here would
// put a pharmacy east of UTC a day out on every early-morning sale.
const PERIODS = [
  { key: 'week', label: 'This Week', days: 7 },
  { key: 'month', label: 'This Month', days: 30 },
  { key: 'year', label: 'This Year', days: 365 },
];

const localDate = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const rangeForPeriod = (days) => {
  const end = new Date();
  const start = new Date();
  start.setDate(start.getDate() - (days - 1));
  return { startDate: localDate(start), endDate: localDate(end) };
};

function ProfitDashboard() {
  const [reportPeriod, setReportPeriod] = useState('month');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (range, periodKey) => {
    setLoading(true);
    setError('');
    try {
      const res = await analyticsService.getProfit(range);
      setData(res?.data || null);
      setReportPeriod(periodKey);
    } catch (err) {
      setError(err?.message || 'Failed to load profit analytics');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(rangeForPeriod(30), 'month');
  }, [load]);

  const applyPeriod = (period) => load(rangeForPeriod(period.days), period.key);

  const applyDateRange = () => {
    if (!startDate || !endDate) {
      setError('Please select both start and end dates.');
      return;
    }
    if (startDate > endDate) {
      setError('Start date must be on or before end date.');
      return;
    }
    load({ startDate, endDate }, 'custom');
  };

  const rows = data?.medicineBreakdown || [];
  const unknown = data?.unknownCostRevenue || 0;

  return (
    <div className="pharmacist-container">
      <div className="page-header">
        <div>
          <h1>Profit &amp; Cost</h1>
          <p className="profit-subtitle">
            Gross profit from real purchase costs recorded against each batch — not an estimated margin.
          </p>
        </div>
      </div>

      {error && <div className="error-message">{error}</div>}

      {/* ── Date range filter — same pattern as Billing.jsx ── */}
      <div className="profit-filter">
        <div className="profit-filter-periods">
          {PERIODS.map((period) => (
            <button
              key={period.key}
              className={reportPeriod === period.key ? 'profit-period-btn active' : 'profit-period-btn'}
              disabled={loading}
              onClick={() => applyPeriod(period)}
            >
              {period.label}
            </button>
          ))}
        </div>
        <div className="profit-filter-custom">
          <input
            type="date"
            aria-label="Start date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
          />
          <span className="profit-filter-to">to</span>
          <input
            type="date"
            aria-label="End date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
          />
          <button className="btn-secondary btn-xs" disabled={loading} onClick={applyDateRange}>
            Apply
          </button>
        </div>
      </div>

      {loading ? (
        <div className="empty-state">Loading…</div>
      ) : !data ? (
        <div className="empty-state">No data.</div>
      ) : (
        <>
          <div className="profit-cards">
            <div className="profit-card">
              <span className="profit-card-label">Revenue</span>
              <span className="profit-card-value">{money(data.totalRevenue)}</span>
              <span className="profit-card-note">after discounts</span>
            </div>
            <div className="profit-card">
              <span className="profit-card-label">COGS</span>
              <span className="profit-card-value">{money(data.totalCOGS)}</span>
              <span className="profit-card-note">what the stock cost you</span>
            </div>
            <div className={`profit-card ${data.grossProfit < 0 ? 'negative' : 'positive'}`}>
              <span className="profit-card-label">Gross Profit</span>
              <span className="profit-card-value">{money(data.grossProfit)}</span>
              <span className="profit-card-note">{data.orderCount} order{data.orderCount === 1 ? '' : 's'}</span>
            </div>
            <div className={`profit-card ${data.grossProfit < 0 ? 'negative' : 'positive'}`}>
              <span className="profit-card-label">Margin</span>
              <span className="profit-card-value">{pct(data.grossMarginPercent)}</span>
              <span className="profit-card-note">of revenue</span>
            </div>
          </div>

          {/* Never hidden: it tells the pharmacist exactly which figure is
              incomplete and the one action that fixes it. */}
          {unknown > 0 && (
            <div className="profit-unknown-note">
              <strong>{money(unknown)}</strong> in sales have no recorded purchase cost and are excluded from COGS.
              Add stock via Purchase Orders to track these going forward.
            </div>
          )}

          <div className="profit-panel">
            <h3>Daily Profit Trend</h3>
            <ProfitTrendChart data={data.dailyTrend || []} />
          </div>

          {(data.categoryBreakdown || []).length > 0 && (
            <div className="profit-panel">
              <h3>By Category</h3>
              <div className="profit-table-wrap">
                <table className="profit-table">
                  <thead>
                    <tr>
                      <th>Category</th>
                      <th className="num">Revenue</th>
                      <th className="num">COGS</th>
                      <th className="num">Profit</th>
                      <th className="num">Margin</th>
                    </tr>
                  </thead>
                  <tbody>
                    {/* A row with nothing costed shows dashes, not a 100%
                        margin — revenue minus a missing cost is not profit. */}
                    {data.categoryBreakdown.map((c) => (
                      <tr key={c.category}>
                        <td>
                          {c.category}
                          {!c.costKnown && <span className="profit-pill">cost unknown</span>}
                        </td>
                        <td className="num">{money(c.revenue)}</td>
                        <td className="num">{c.costKnown ? money(c.cogs) : '—'}</td>
                        {/* A dash must read as "unknown", so it stays neutral —
                            in profit-green it would imply a positive figure. */}
                        <td className={!c.costKnown ? 'num' : (c.profit < 0 ? 'num profit-neg' : 'num profit-pos')}>
                          {c.costKnown ? money(c.profit) : '—'}
                        </td>
                        <td className="num">{c.costKnown ? pct(c.marginPercent) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {(data.topLossItems || []).length > 0 && (
            <div className="profit-panel">
              <h3>Selling at a Loss</h3>
              <p className="profit-subtle">
                These are priced below what they cost you. Check the selling price or the supplier cost.
              </p>
              <div className="profit-table-wrap">
                <table className="profit-table">
                  <thead>
                    <tr>
                      <th>Medicine</th>
                      <th className="num">Revenue</th>
                      <th className="num">COGS</th>
                      <th className="num">Loss</th>
                      <th className="num">Margin</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.topLossItems.map((m) => (
                      <tr key={m.medicineId || m.medicineName}>
                        <td>{m.medicineName}</td>
                        <td className="num">{money(m.revenue)}</td>
                        <td className="num">{money(m.cogs)}</td>
                        <td className="num profit-neg">{money(m.profit)}</td>
                        <td className="num profit-neg">{pct(m.marginPercent)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="profit-panel">
            <h3>Medicine-wise Breakdown</h3>
            {rows.length === 0 ? (
              <div className="empty-state">No sales in this period.</div>
            ) : (
              <div className="profit-table-wrap">
                <table className="profit-table">
                  <thead>
                    <tr>
                      <th>Medicine</th>
                      <th className="num">Revenue</th>
                      <th className="num">COGS</th>
                      <th className="num">Profit</th>
                      <th className="num">Margin</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((m) => (
                      <tr key={m.medicineId || m.medicineName}>
                        <td>
                          {m.medicineName}
                          {/* Flagged whenever ANY of the row's revenue is
                              uncosted — a partly-costed row still shows its
                              numbers, but they understate the true cost. */}
                          {m.unknownCostRevenue > 0 && (
                            <span className="profit-pill">cost unknown</span>
                          )}
                        </td>
                        <td className="num">{money(m.revenue)}</td>
                        <td className="num">{m.costKnown ? money(m.cogs) : '—'}</td>
                        <td className={!m.costKnown ? 'num' : (m.profit < 0 ? 'num profit-neg' : 'num profit-pos')}>
                          {m.costKnown ? money(m.profit) : '—'}
                        </td>
                        <td className="num">{m.costKnown ? pct(m.marginPercent) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export default ProfitDashboard;
