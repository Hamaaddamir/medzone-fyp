import { useState, useEffect, useCallback, useRef } from 'react';
import { jsPDF } from 'jspdf';
import { useAuth } from '../context/AuthContext';
import analyticsService from '../services/analytics.service';
import ProfitTrendChart from './ProfitTrendChart';
import './pharmacist.css';
import './ProfitDashboard.css';

const money = (n) => `Rs ${Number(n || 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct = (n) => `${Number(n || 0).toFixed(1)}%`;

// ── Local-date helpers ───────────────────────────────────────────────────────
// All in LOCAL time, matching how the server buckets a day (see toLocalBound
// in routes/analytics.js) — an ISO/UTC date here would put a pharmacy east of
// UTC a day out on every early-morning sale, which is exactly the sale a
// day-end report cares most about getting right.
const localDate = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parseLocalDate = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const addDays = (dateStr, n) => {
  const d = parseLocalDate(dateStr);
  d.setDate(d.getDate() + n);
  return localDate(d);
};
const todayStr = () => localDate(new Date());
const mondayOfWeek = (dateStr) => {
  const d = parseLocalDate(dateStr);
  const dow = d.getDay(); // 0 = Sunday .. 6 = Saturday
  d.setDate(d.getDate() + (dow === 0 ? -6 : 1 - dow));
  return localDate(d);
};
const firstOfMonth = (dateStr) => `${dateStr.slice(0, 7)}-01`;
const daySpan = (start, end) => Math.round((parseLocalDate(end) - parseLocalDate(start)) / 86400000) + 1;

const QUICK_PERIODS = [
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'This Week' },
  { key: 'month', label: 'This Month' },
  { key: 'custom', label: 'Custom Range' },
];

// Breakdown table (By Medicine / By Category) — the main view is compact by
// design, so it only ever shows this many rows before "Show all" is pressed.
const BREAKDOWN_TOP_N = 10;
const BREAKDOWN_SORTERS = {
  revenue: (a, b) => b.revenue - a.revenue,
  profit: (a, b) => b.profit - a.profit,
  margin: (a, b) => b.marginPercent - a.marginPercent,
};
const breakdownRowName = (r) => r.medicineName || r.category || '';

/** The date range for a quick period, as of right now. */
function rangeForPeriod(period, custom) {
  const today = todayStr();
  if (period === 'today') return { startDate: today, endDate: today };
  if (period === 'week') return { startDate: mondayOfWeek(today), endDate: today };
  if (period === 'month') return { startDate: firstOfMonth(today), endDate: today };
  return { startDate: custom.startDate, endDate: custom.endDate };
}

/**
 * The comparison figures shown under the summary strip. 'Today' gets the two
 * named comparisons the brief asks for; Week/Month get one — the immediately
 * preceding period of the SAME length (a partial week-to-date is compared
 * against the same number of days the week before, not a full previous week,
 * so a Wednesday check-in isn't compared against 7 days of someone else's
 * sales). Custom has no natural "previous" analog and gets none.
 */
function comparisonsFor(period, range) {
  const today = todayStr();
  if (period === 'today') {
    return [
      { label: 'Yesterday', range: { startDate: addDays(today, -1), endDate: addDays(today, -1) } },
      { label: 'Same day last week', range: { startDate: addDays(today, -7), endDate: addDays(today, -7) } },
    ];
  }
  if (period === 'week' || period === 'month') {
    const span = daySpan(range.startDate, range.endDate);
    return [{
      label: period === 'week' ? 'Previous Week' : 'Previous Month',
      range: { startDate: addDays(range.startDate, -span), endDate: addDays(range.endDate, -span) },
    }];
  }
  return [];
}

const csvCell = (v) => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csvRow = (cells) => cells.map(csvCell).join(',');

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const slugify = (s) => String(s || '').trim().replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** A readable date-range segment for the exported filename — "September-2026"
 * for a full calendar month, "2026-09-22-to-2026-09-27" otherwise, rather
 * than a period key nobody outside this file would recognise. */
const periodSlugFor = (period, range) => {
  if (!range?.startDate || !range?.endDate) return 'Report';
  if (range.startDate === range.endDate) return range.startDate;
  if (period === 'month') {
    const [y, m] = range.startDate.split('-').map(Number);
    return `${MONTH_NAMES[m - 1]}-${y}`;
  }
  return `${range.startDate}-to-${range.endDate}`;
};

function ProfitDashboard() {
  const { user } = useAuth();
  const [period, setPeriod] = useState('today');
  const [customRange, setCustomRange] = useState({ startDate: '', endDate: '' });
  const [customDraft, setCustomDraft] = useState({ startDate: '', endDate: '' });
  const [data, setData] = useState(null);
  const [comparisons, setComparisons] = useState([]);
  const [breakdownTab, setBreakdownTab] = useState('medicine'); // 'medicine' | 'category'
  const [breakdownSearch, setBreakdownSearch] = useState('');
  const [breakdownSort, setBreakdownSort] = useState('revenue'); // 'revenue' | 'profit' | 'margin'
  const [showAllCosted, setShowAllCosted] = useState(false);
  const [showUncosted, setShowUncosted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);
  // Read by the print export — kept alongside state rather than recomputed
  // from it, since the export must describe exactly what was on screen.
  const rangeRef = useRef(null);

  const load = useCallback(async (activePeriod, custom) => {
    if (activePeriod === 'custom' && (!custom.startDate || !custom.endDate)) {
      return;
    }
    if (activePeriod === 'custom' && custom.startDate > custom.endDate) {
      setError('Start date must be on or before end date.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const range = rangeForPeriod(activePeriod, custom);
      rangeRef.current = range;
      const compareDefs = comparisonsFor(activePeriod, range);

      const [mainRes, ...compareRes] = await Promise.all([
        analyticsService.getProfit(range),
        ...compareDefs.map((c) => analyticsService.getProfit(c.range).catch(() => null)),
      ]);

      setData(mainRes?.data || null);
      setComparisons(
        compareDefs.map((c, i) => ({
          label: c.label,
          // A failed comparison fetch shows nothing rather than a wrong
          // number — this is a secondary, "for context" figure, never worth
          // failing the whole page over.
          revenue: compareRes[i]?.data?.totalRevenue ?? null,
        }))
      );
    } catch (err) {
      setError(err?.message || 'Failed to load profit analytics');
    } finally {
      setLoading(false);
    }
  }, []);

  // Lands on Today with real data immediately — no date picker to fiddle with
  // first.
  useEffect(() => {
    load('today', customRange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectPeriod = (key) => {
    setPeriod(key);
    if (key !== 'custom') load(key, customRange);
  };

  // Switching what the breakdown describes (medicine vs. category) resets
  // its view state — a search term or "show all" left over from the other
  // tab would silently look like a bug (e.g. a medicine search filtering out
  // every category row) rather than an empty result.
  const selectBreakdownTab = (key) => {
    setBreakdownTab(key);
    setBreakdownSearch('');
    setBreakdownSort('revenue');
    setShowAllCosted(false);
    setShowUncosted(false);
  };

  const applyCustomRange = () => {
    if (!customDraft.startDate || !customDraft.endDate) {
      setError('Please select both start and end dates.');
      return;
    }
    if (customDraft.startDate > customDraft.endDate) {
      setError('Start date must be on or before end date.');
      return;
    }
    setCustomRange(customDraft);
    load('custom', customDraft);
  };

  const periodLabel = QUICK_PERIODS.find((p) => p.key === period)?.label || 'Custom Range';
  // Full, unfiltered breakdown — used as-is by the PDF/CSV export, which is a
  // complete record rather than an at-a-glance screen.
  const rows = breakdownTab === 'medicine' ? (data?.medicineBreakdown || []) : (data?.categoryBreakdown || []);
  const unknown = data?.unknownCostRevenue || 0;
  const cashierRows = data?.cashierBreakdown || [];
  const cashierRevenueTotal = cashierRows.reduce((s, r) => s + (r.revenue || 0), 0);

  // On-screen breakdown: searched, split into costed/uncosted so a month of
  // 100+ items never dumps into one scrolling table, and rows with no
  // recorded cost (all dashes) don't crowd out the ones with real numbers.
  const breakdownSearchLower = breakdownSearch.trim().toLowerCase();
  const searchedRows = breakdownSearchLower
    ? rows.filter((r) => breakdownRowName(r).toLowerCase().includes(breakdownSearchLower))
    : rows;
  const costedRows = searchedRows.filter((r) => r.costKnown);
  const uncostedRows = searchedRows.filter((r) => !r.costKnown);
  const sortedCostedRows = [...costedRows].sort(BREAKDOWN_SORTERS[breakdownSort]);
  const visibleCostedRows = showAllCosted ? sortedCostedRows : sortedCostedRows.slice(0, BREAKDOWN_TOP_N);
  const hiddenCostedCount = sortedCostedRows.length - visibleCostedRows.length;
  const sortedUncostedRows = [...uncostedRows].sort((a, b) => b.revenue - a.revenue);
  const uncostedRevenueTotal = uncostedRows.reduce((s, r) => s + (r.revenue || 0), 0);
  const hasPartialCostRow = sortedCostedRows.some((r) => r.unknownCostRevenue > 0);

  // ── Export ──────────────────────────────────────────────────────────────

  const reportMeta = () => {
    const range = rangeRef.current;
    const generated = new Date().toLocaleString('en-PK', { dateStyle: 'medium', timeStyle: 'short' });
    const periodText = range
      ? (range.startDate === range.endDate ? range.startDate : `${range.startDate} to ${range.endDate}`)
      : '';
    return { generated, periodText };
  };

  // Builds and saves an actual .pdf file straight to disk via jsPDF — no
  // print dialog, no new tab. Tables are drawn by hand (rects + text) rather
  // than with an autoTable plugin, so this pulls in exactly one dependency.
  const downloadPdf = () => {
    if (!data) return;
    setDownloading(true);
    try {
      const { generated, periodText } = reportMeta();
      const breakdownTitle = breakdownTab === 'medicine' ? 'By Medicine' : 'By Category';
      const isMed = breakdownTab === 'medicine';

      const doc = new jsPDF({ unit: 'pt', format: 'a4' });
      const PAGE_W = doc.internal.pageSize.getWidth();
      const PAGE_H = doc.internal.pageSize.getHeight();
      const MARGIN = 40;
      const CONTENT_W = PAGE_W - MARGIN * 2;
      const FOOTER_Y = PAGE_H - 24;
      let y = MARGIN;

      const ensureRoom = (h) => {
        if (y + h > FOOTER_Y - 8) {
          doc.addPage();
          y = MARGIN;
        }
      };

      const heading = (text) => {
        ensureRoom(28);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(11);
        doc.setTextColor(17, 17, 17);
        doc.text(text.toUpperCase(), MARGIN, y);
        doc.setDrawColor(17, 17, 17);
        doc.setLineWidth(1);
        doc.line(MARGIN, y + 4, PAGE_W - MARGIN, y + 4);
        y += 20;
      };

      // columns: [{ label, width, align }]. Draws its own header row on every
      // page it spills onto, so a 100+ row breakdown stays readable.
      const table = (columns, dataRows, emptyLabel) => {
        const rowH = 18;
        const drawHeader = () => {
          doc.setFillColor(17, 17, 17);
          doc.rect(MARGIN, y, CONTENT_W, rowH, 'F');
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(8.5);
          doc.setTextColor(255, 255, 255);
          let x = MARGIN;
          columns.forEach((col) => {
            const tx = col.align === 'right' ? x + col.width - 6 : x + 6;
            doc.text(col.label.toUpperCase(), tx, y + 12, { align: col.align === 'right' ? 'right' : 'left' });
            x += col.width;
          });
          y += rowH;
        };

        ensureRoom(rowH * 2);
        drawHeader();

        const body = dataRows.length ? dataRows : [null];
        body.forEach((r, i) => {
          if (y + rowH > FOOTER_Y - 8) {
            doc.addPage();
            y = MARGIN;
            drawHeader();
          }
          if (r && i % 2 === 1) {
            doc.setFillColor(247, 247, 247);
            doc.rect(MARGIN, y, CONTENT_W, rowH, 'F');
          }
          doc.setFont('helvetica', r?._bold ? 'bold' : 'normal');
          doc.setFontSize(9);
          let x = MARGIN;
          if (!r) {
            doc.setTextColor(107, 114, 128);
            doc.text(emptyLabel, MARGIN + 6, y + 12);
          } else {
            columns.forEach((col) => {
              const raw = col.value(r);
              const tone = col.tone ? col.tone(r) : null;
              doc.setTextColor(...(tone === 'pos' ? [10, 107, 50] : tone === 'neg' ? [185, 28, 28] : [17, 17, 17]));
              const tx = col.align === 'right' ? x + col.width - 6 : x + 6;
              doc.text(String(raw), tx, y + 12, { align: col.align === 'right' ? 'right' : 'left' });
              x += col.width;
            });
          }
          y += rowH;
        });
        y += 14;
      };

      // ── Header ──
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(17);
      doc.setTextColor(17, 17, 17);
      doc.text(user?.pharmacyName || 'Pharmacy', MARGIN, y);
      y += 20;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(75, 85, 99);
      doc.text(`Period: ${periodText} (${periodLabel})`, MARGIN, y);
      y += 13;
      doc.text(`Generated on: ${generated}`, MARGIN, y);
      y += 10;
      doc.setDrawColor(209, 213, 219);
      doc.setLineWidth(0.75);
      doc.line(MARGIN, y, PAGE_W - MARGIN, y);
      y += 22;

      // ── Summary ──
      heading('Summary');
      const summaryCols = [
        { label: 'Revenue', width: CONTENT_W / 6, align: 'right', value: () => money(data.totalRevenue) },
        { label: 'COGS', width: CONTENT_W / 6, align: 'right', value: () => money(data.totalCOGS) },
        { label: 'Gross Profit', width: CONTENT_W / 6, align: 'right', value: () => money(data.grossProfit), tone: () => (data.grossProfit < 0 ? 'neg' : 'pos') },
        { label: 'Margin', width: CONTENT_W / 6, align: 'right', value: () => pct(data.grossMarginPercent) },
        { label: 'Sales', width: CONTENT_W / 6, align: 'right', value: () => data.orderCount },
        { label: 'Discounts', width: CONTENT_W / 6, align: 'right', value: () => money(data.totalDiscounts) },
      ];
      table(summaryCols, [{}], '');

      // ── Cashier Breakdown ──
      heading('Cashier Breakdown');
      const cashierCols = [
        { label: 'Cashier', width: CONTENT_W * 0.34, align: 'left', value: (r) => r.cashierName },
        { label: 'Sales', width: CONTENT_W * 0.14, align: 'right', value: (r) => r.salesCount },
        { label: 'Revenue', width: CONTENT_W * 0.18, align: 'right', value: (r) => money(r.revenue) },
        { label: 'Avg Ticket', width: CONTENT_W * 0.18, align: 'right', value: (r) => money(r.avgTicket) },
        { label: 'Share', width: CONTENT_W * 0.16, align: 'right', value: (r) => pct(r.sharePercent) },
      ];
      table(cashierCols, cashierRows, 'No sales in this period.');

      // ── Breakdown (By Medicine / By Category) — the full, unfiltered list,
      // since an exported record should be complete, not the on-screen top-N.
      heading(breakdownTitle);
      const breakdownCols = [
        { label: isMed ? 'Medicine' : 'Category', width: CONTENT_W * 0.34, align: 'left', value: (r) => r.medicineName || r.category },
        { label: 'Revenue', width: CONTENT_W * 0.165, align: 'right', value: (r) => money(r.revenue) },
        { label: 'COGS', width: CONTENT_W * 0.165, align: 'right', value: (r) => (r.costKnown ? money(r.cogs) : '—') },
        { label: 'Profit', width: CONTENT_W * 0.165, align: 'right', value: (r) => (r.costKnown ? money(r.profit) : '—'), tone: (r) => (!r.costKnown ? null : (r.profit < 0 ? 'neg' : 'pos')) },
        { label: 'Margin', width: CONTENT_W * 0.165, align: 'right', value: (r) => (r.costKnown ? pct(r.marginPercent) : '—') },
      ];
      table(breakdownCols, rows, 'No sales in this period.');

      // ── Footer, on every page ──
      const pageCount = doc.getNumberOfPages();
      for (let p = 1; p <= pageCount; p += 1) {
        doc.setPage(p);
        doc.setDrawColor(209, 213, 219);
        doc.setLineWidth(0.5);
        doc.line(MARGIN, FOOTER_Y - 8, PAGE_W - MARGIN, FOOTER_Y - 8);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(107, 114, 128);
        doc.text('Generated by MedZone', MARGIN, FOOTER_Y);
        doc.text(`Page ${p} of ${pageCount}`, PAGE_W - MARGIN, FOOTER_Y, { align: 'right' });
      }

      const pharmacySlug = slugify(user?.pharmacyName);
      const periodSlug = periodSlugFor(period, rangeRef.current);
      const filename = `MedZone-Profit-Report${pharmacySlug ? `-${pharmacySlug}` : ''}-${periodSlug}.pdf`;
      doc.save(filename);
    } finally {
      setDownloading(false);
    }
  };

  const downloadCsv = () => {
    if (!data) return;
    const { periodText } = reportMeta();
    const lines = [];
    lines.push(csvRow([user?.pharmacyName || 'Pharmacy']));
    lines.push(csvRow([`Period: ${periodText} (${periodLabel})`]));
    lines.push('');
    lines.push(csvRow(['Revenue', 'COGS', 'Gross Profit', 'Margin %', 'Sales', 'Discounts']));
    lines.push(csvRow([data.totalRevenue, data.totalCOGS, data.grossProfit, data.grossMarginPercent, data.orderCount, data.totalDiscounts]));
    lines.push('');
    lines.push(csvRow(['Cashier Breakdown']));
    lines.push(csvRow(['Cashier', 'Sales', 'Revenue', 'Avg Ticket', 'Share %']));
    cashierRows.forEach((c) => lines.push(csvRow([c.cashierName, c.salesCount, c.revenue, c.avgTicket, c.sharePercent])));
    lines.push('');
    const isMed = breakdownTab === 'medicine';
    lines.push(csvRow([isMed ? 'By Medicine' : 'By Category']));
    lines.push(csvRow([isMed ? 'Medicine' : 'Category', 'Revenue', 'COGS', 'Profit', 'Margin %']));
    rows.forEach((r) => lines.push(csvRow([
      r.medicineName || r.category, r.revenue, r.costKnown ? r.cogs : '', r.costKnown ? r.profit : '', r.costKnown ? r.marginPercent : '',
    ])));

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `profit-report-${period}-${todayStr()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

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

      <div className="profit-toolbar">
        <div>
          <div className="profit-tabs" role="tablist">
            {QUICK_PERIODS.map((p) => (
              <button
                key={p.key}
                role="tab"
                aria-selected={period === p.key}
                className={period === p.key ? 'profit-tab-btn active' : 'profit-tab-btn'}
                disabled={loading}
                onClick={() => selectPeriod(p.key)}
              >
                {p.label}
              </button>
            ))}
          </div>
          {period === 'custom' && (
            <div className="profit-custom-range">
              <input
                type="date"
                aria-label="Start date"
                value={customDraft.startDate}
                onChange={(e) => setCustomDraft((d) => ({ ...d, startDate: e.target.value }))}
              />
              <span className="profit-to">to</span>
              <input
                type="date"
                aria-label="End date"
                value={customDraft.endDate}
                onChange={(e) => setCustomDraft((d) => ({ ...d, endDate: e.target.value }))}
              />
              <button className="btn-secondary btn-xs" disabled={loading} onClick={applyCustomRange}>
                Apply
              </button>
            </div>
          )}
        </div>

        <div className="profit-download">
          <button
            className="btn-primary"
            disabled={loading || downloading || !data}
            onClick={downloadPdf}
          >
            <i className="bi bi-file-earmark-pdf me-1"></i>
            {downloading ? 'Preparing…' : 'Download Report (PDF)'}
          </button>
          <button className="btn-secondary" disabled={loading || !data} onClick={downloadCsv}>
            <i className="bi bi-file-earmark-spreadsheet me-1"></i>CSV
          </button>
        </div>
      </div>

      {loading ? (
        <div className="empty-state">Loading…</div>
      ) : !data ? (
        <div className="empty-state">Select a period to view its report.</div>
      ) : (
        <>
          <div className="profit-stat-grid">
            <div className="profit-stat-card">
              <span className="profit-stat-label">Revenue</span>
              <span className="profit-stat-value">{money(data.totalRevenue)}</span>
            </div>
            <div className="profit-stat-card">
              <span className="profit-stat-label">COGS</span>
              <span className="profit-stat-value">{money(data.totalCOGS)}</span>
            </div>
            <div className="profit-stat-card">
              <span className="profit-stat-label">Gross Profit</span>
              <span className={`profit-stat-value ${data.grossProfit < 0 ? 'negative' : 'positive'}`}>
                {money(data.grossProfit)}
              </span>
            </div>
            <div className="profit-stat-card">
              <span className="profit-stat-label">Margin</span>
              <span className={`profit-stat-value ${data.grossProfit < 0 ? 'negative' : 'positive'}`}>
                {pct(data.grossMarginPercent)}
              </span>
            </div>
          </div>

          <div className="profit-summary-secondary">
            <span>Sales: <span className="value">{data.orderCount}</span></span>
            <span>Discounts: <span className="value">{money(data.totalDiscounts)}</span></span>
          </div>
          {comparisons.length > 0 && (
            <div className="profit-summary-comparison">
              {comparisons.map((c) => (
                <span key={c.label}>
                  {c.label}: <span className="value">{c.revenue === null ? '—' : money(c.revenue)}</span>
                </span>
              ))}
            </div>
          )}

          {/* Never hidden: it tells the pharmacist exactly which figure is
              incomplete and the one action that fixes it. */}
          {unknown > 0 && (
            <div className="profit-notice">
              <i className="bi bi-exclamation-triangle-fill"></i>
              <span>
                <strong>{money(unknown)}</strong> in sales have no recorded purchase cost and are excluded from COGS.
                Add stock via Purchase Orders to track these going forward.
              </span>
            </div>
          )}

          <div className="profit-panel">
            <h3>Cashier Breakdown</h3>
            {cashierRows.length === 0 ? (
              <div className="empty-state">No sales in this period.</div>
            ) : (
              <div className="profit-table-wrap">
                <table className="profit-table">
                  <thead>
                    <tr>
                      <th>Cashier</th>
                      <th className="num">Sales</th>
                      <th className="num">Revenue</th>
                      <th className="num">Avg Ticket</th>
                      <th className="num">Share</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cashierRows.map((c) => (
                      <tr key={c.cashierId || 'online'}>
                        <td>{c.cashierName}</td>
                        <td className="num">{c.salesCount}</td>
                        <td className="num">{money(c.revenue)}</td>
                        <td className="num">{money(c.avgTicket)}</td>
                        <td className="num">{pct(c.sharePercent)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td>Total</td>
                      <td className="num">{data.orderCount}</td>
                      <td className="num">{money(cashierRevenueTotal)}</td>
                      <td className="num"></td>
                      <td className="num">100.0%</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>

          <div className="profit-panel">
            <h3>Daily Trend</h3>
            <ProfitTrendChart data={data.dailyTrend || []} />
          </div>

          <div className="profit-breakdown-tabs" role="tablist">
            <button
              role="tab"
              aria-selected={breakdownTab === 'medicine'}
              className={breakdownTab === 'medicine' ? 'profit-breakdown-tab active' : 'profit-breakdown-tab'}
              onClick={() => selectBreakdownTab('medicine')}
            >
              By Medicine
            </button>
            <button
              role="tab"
              aria-selected={breakdownTab === 'category'}
              className={breakdownTab === 'category' ? 'profit-breakdown-tab active' : 'profit-breakdown-tab'}
              onClick={() => selectBreakdownTab('category')}
            >
              By Category
            </button>
          </div>

          <div className="profit-panel">
            <div className="profit-breakdown-controls">
              <input
                type="search"
                className="profit-search"
                placeholder={`Search ${breakdownTab === 'medicine' ? 'medicines' : 'categories'}…`}
                value={breakdownSearch}
                onChange={(e) => {
                  setBreakdownSearch(e.target.value);
                  setShowAllCosted(false);
                }}
              />
              <label className="profit-sort">
                Sort by
                <select value={breakdownSort} onChange={(e) => setBreakdownSort(e.target.value)}>
                  <option value="revenue">Revenue</option>
                  <option value="profit">Profit</option>
                  <option value="margin">Margin</option>
                </select>
              </label>
            </div>

            {rows.length === 0 ? (
              <div className="empty-state">No sales in this period.</div>
            ) : searchedRows.length === 0 ? (
              <div className="empty-state">No {breakdownTab === 'medicine' ? 'medicines' : 'categories'} match &quot;{breakdownSearch}&quot;.</div>
            ) : (
              <>
                {costedRows.length === 0 ? (
                  <div className="empty-state">No costed sales match this search.</div>
                ) : (
                  <>
                    <div className="profit-table-wrap">
                      <table className="profit-table">
                        <thead>
                          <tr>
                            <th>{breakdownTab === 'medicine' ? 'Medicine' : 'Category'}</th>
                            <th className="num">Revenue</th>
                            <th className="num">COGS</th>
                            <th className="num">Profit</th>
                            <th className="num">Margin</th>
                          </tr>
                        </thead>
                        <tbody>
                          {visibleCostedRows.map((r) => (
                            <tr key={r.medicineId || breakdownRowName(r)}>
                              <td>
                                {breakdownRowName(r)}
                                {/* A partly-costed row still shows real numbers,
                                    but they understate the true cost — a plain
                                    asterisk footnotes that without a per-row
                                    colored pill. */}
                                {r.unknownCostRevenue > 0 && <sup className="profit-partial-note">*</sup>}
                              </td>
                              <td className="num">{money(r.revenue)}</td>
                              <td className="num">{money(r.cogs)}</td>
                              <td className={r.profit < 0 ? 'num profit-neg' : 'num profit-pos'}>{money(r.profit)}</td>
                              <td className="num">{pct(r.marginPercent)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {hasPartialCostRow && (
                      <p className="profit-footnote">* part of this item&apos;s revenue has no recorded cost and is excluded from its COGS/profit.</p>
                    )}
                    {hiddenCostedCount > 0 ? (
                      <button className="profit-show-more" onClick={() => setShowAllCosted(true)}>
                        Show all {sortedCostedRows.length} ({hiddenCostedCount} more)
                      </button>
                    ) : sortedCostedRows.length > BREAKDOWN_TOP_N && (
                      <button className="profit-show-more" onClick={() => setShowAllCosted(false)}>
                        Show top {BREAKDOWN_TOP_N} only
                      </button>
                    )}
                  </>
                )}

                {uncostedRows.length > 0 && (
                  <div className="profit-uncosted">
                    <button
                      className="profit-uncosted-toggle"
                      aria-expanded={showUncosted}
                      onClick={() => setShowUncosted((v) => !v)}
                    >
                      <span className="profit-uncosted-caret">{showUncosted ? '▾' : '▸'}</span>
                      {uncostedRows.length} item{uncostedRows.length === 1 ? '' : 's'} without recorded cost — {money(uncostedRevenueTotal)} in revenue
                    </button>
                    {showUncosted && (
                      <div className="profit-table-wrap">
                        <table className="profit-table">
                          <thead>
                            <tr>
                              <th>{breakdownTab === 'medicine' ? 'Medicine' : 'Category'}</th>
                              <th className="num">Revenue</th>
                            </tr>
                          </thead>
                          <tbody>
                            {sortedUncostedRows.map((r) => (
                              <tr key={r.medicineId || breakdownRowName(r)}>
                                <td>{breakdownRowName(r)}</td>
                                <td className="num">{money(r.revenue)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export default ProfitDashboard;
