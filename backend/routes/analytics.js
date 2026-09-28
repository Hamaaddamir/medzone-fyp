import express from 'express';
import mongoose from 'mongoose';

import Order from '../models/Order.js';
import Medicine from '../models/Medicine.js';
import User from '../models/User.js';
import { protect } from '../middleware/auth.js';
import { REVENUE_STATUSES } from '../utils/orderFlow.js';

const router = express.Router();

const isObjectId = (v) => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);

/**
 * YYYY-MM-DD in LOCAL time. Deliberately not toISOString().slice(0, 10), which
 * buckets by UTC: east of UTC an early-morning sale would be charted on the
 * previous day, and the day's bar would disagree with the same day's range
 * filter (see toLocalBound below).
 */
const localDayKey = (value) => {
    const d = new Date(value);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const marginOf = (profit, revenue) => (revenue > 0 ? round2((profit / revenue) * 100) : 0);

/**
 * Turn a YYYY-MM-DD string into a LOCAL start- or end-of-day instant.
 *
 * The components are read out and fed to the Date constructor rather than
 * letting it parse the string, because `new Date('2026-09-16')` is defined to
 * parse a bare date as UTC midnight. A pharmacy in UTC+5 asking for "today"
 * would then get a window starting at 05:00 local, silently excluding every
 * sale rung up before 5am — and a till that opens early or runs past midnight
 * is exactly where an hours-wide hole does the most damage. In a timezone
 * behind UTC the same parse lands on the previous day entirely.
 *
 * Anything that isn't a bare date (a full ISO timestamp) is passed through to
 * the normal parser, which is unambiguous.
 */
const toLocalBound = (value, endOfDay) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value).trim());
    if (m) {
        const [, y, mo, da] = m;
        return endOfDay
            ? new Date(Number(y), Number(mo) - 1, Number(da), 23, 59, 59, 999)
            : new Date(Number(y), Number(mo) - 1, Number(da), 0, 0, 0, 0);
    }
    const d = new Date(value);
    return isNaN(d.getTime()) ? null : d;
};

/**
 * Parse a date range, inclusive at both ends. `endDate` covers the whole of
 * its day — an exclusive midnight bound silently drops the most recent day,
 * which is the one a pharmacist checking today's profit cares about most.
 */
const parseRange = (startDate, endDate) => {
    const range = {};
    if (startDate) {
        const d = toLocalBound(startDate, false);
        if (d) range.$gte = d;
    }
    if (endDate) {
        const d = toLocalBound(endDate, true);
        if (d) range.$lte = d;
    }
    return Object.keys(range).length ? range : null;
};

/**
 * Revenue attributed to one line, net of the order's discount.
 *
 * The discount is a cart-level percentage stored on the order, so a line's own
 * `totalPrice` is PRE-discount while `order.totalAmount` is post. Apportioning
 * it across lines pro-rata by their share of the subtotal is what makes the
 * per-medicine and per-category figures add back up to totalRevenue — without
 * this they overstate by exactly the discount.
 *
 * The discount is NEVER added to COGS. It is a reduction in what was earned,
 * not a cost that was incurred; treating it as a cost would understate margin
 * and misattribute a pricing decision as a purchasing one.
 */
const lineRevenue = (line, order) => {
    const gross = Number(line.totalPrice) || 0;
    const discount = Number(order.discountAmount) || 0;
    if (discount <= 0) return gross;
    // Prefer the stored subtotal; fall back to summing the lines for an order
    // written before `subtotal` existed on the schema.
    const subtotal = Number(order.subtotal) > 0
        ? Number(order.subtotal)
        : (order.items || []).reduce((s, i) => s + (Number(i.totalPrice) || 0), 0);
    if (subtotal <= 0) return gross;
    return gross * (1 - discount / subtotal);
};

/**
 * @swagger
 * /api/analytics/profit:
 *   get:
 *     summary: True profit and cost analytics from recorded purchase costs
 *     description: >
 *       Gross profit built from cost snapshots frozen at the moment of sale
 *       (Order.items[].cogs), never from live MedicineBatch data — so a past
 *       sale's profit never changes. Revenue is always net of any POS discount.
 *       Sales whose cost is not known are reported separately as
 *       unknownCostRevenue and excluded from COGS rather than counted as margin.
 *     tags: [Analytics]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: startDate
 *         schema: { type: string, format: date }
 *       - in: query
 *         name: endDate
 *         schema: { type: string, format: date }
 *       - in: query
 *         name: branchId
 *         schema: { type: string }
 *         description: CEO only — scope to one branch. Managers are always scoped to their own.
 *     responses:
 *       200: { description: Profit analytics for the range }
 *       403: { description: Not a manager or CEO }
 */
router.get('/profit', protect, async (req, res) => {
    try {
        const role = req.user.role;
        if (role !== 'pharmacist' && role !== 'ceo') {
            return res.status(403).json({ success: false, message: 'Not authorised to view profit analytics' });
        }

        // ─── Scope ───────────────────────────────────────────────────────────
        // A manager only ever sees their own branch — branchId from the query
        // is ignored for them entirely, not merely validated, so there is no
        // parameter to probe. A CEO sees their own branches and may narrow to
        // one, but only one that is genuinely theirs.
        let branchIds;
        if (role === 'pharmacist') {
            branchIds = [new mongoose.Types.ObjectId(String(req.user.id))];
        } else {
            const managers = await User.find({ parentId: req.user.id, role: 'pharmacist' }).select('_id');
            const owned = managers.map((m) => m._id);
            const requested = req.query.branchId;
            if (requested) {
                if (!isObjectId(requested) || !owned.some((id) => String(id) === String(requested))) {
                    return res.status(404).json({ success: false, message: 'Branch not found' });
                }
                branchIds = [new mongoose.Types.ObjectId(String(requested))];
            } else {
                branchIds = owned;
            }
        }

        const filter = {
            branchId: { $in: branchIds },
            orderStatus: { $in: REVENUE_STATUSES },
        };
        const range = parseRange(req.query.startDate, req.query.endDate);
        if (range) filter.createdAt = range;

        const orders = await Order.find(filter)
            .select('items totalAmount subtotal discountAmount createdAt branchId soldBy orderType')
            .lean();

        // Category comes off the Medicine record, which the order line does not
        // snapshot. One query for every medicine referenced across the range,
        // not a lookup per line.
        const medicineIds = [...new Set(
            orders.flatMap((o) => (o.items || []).map((i) => String(i.medicineId)).filter(Boolean))
        )];
        const medsById = new Map(
            (await Medicine.find({ _id: { $in: medicineIds } }).select('_id category').lean())
                .map((m) => [String(m._id), m])
        );

        // Cashier names for the breakdown below. Only walk-in sales carry a
        // real `soldBy` (routes/cashier.js); an online/pickup order has none
        // and is grouped under the 'online' sentinel key instead — a sale
        // nobody at the till rang up still has to reconcile into the total.
        const cashierIds = [...new Set(orders.map((o) => String(o.soldBy || '')).filter(Boolean))];
        const cashiersById = new Map(
            (await User.find({ _id: { $in: cashierIds } }).select('_id name').lean())
                .map((u) => [String(u._id), u])
        );

        let totalRevenue = 0;
        let totalCOGS = 0;
        let unknownCostRevenue = 0;
        let totalDiscounts = 0;

        const byMedicine = new Map();
        const byCategory = new Map();
        const byDay = new Map();
        const byCashier = new Map();

        for (const order of orders) {
            const day = localDayKey(order.createdAt);
            if (!byDay.has(day)) byDay.set(day, { date: day, revenue: 0, cogs: 0, unknownCostRevenue: 0 });
            const dayRow = byDay.get(day);

            totalDiscounts += Number(order.discountAmount) || 0;

            // One row per CASHIER, one count per ORDER (not per line) — "how
            // many sales did Ahmed process today", not how many medicines.
            const cashierKey = order.soldBy ? String(order.soldBy) : 'online';
            if (!byCashier.has(cashierKey)) {
                byCashier.set(cashierKey, {
                    cashierId: order.soldBy ? cashierKey : null,
                    cashierName: order.soldBy
                        ? (cashiersById.get(cashierKey)?.name || 'Former staff')
                        : 'Online Orders',
                    salesCount: 0,
                    revenue: 0,
                });
            }
            const cashierRow = byCashier.get(cashierKey);
            cashierRow.salesCount += 1;

            for (const line of order.items || []) {
                const revenue = lineRevenue(line, order);
                // A line is only costed when the sale actually recorded which
                // lots it drew from. Everything else — stock that predates
                // purchase orders, a snapshot still in the retry queue, an
                // online order — is surfaced, never guessed at.
                const known = line.costKnown === true;
                const cogs = known ? (Number(line.cogs) || 0) : 0;

                totalRevenue += revenue;
                totalCOGS += cogs;
                if (!known) unknownCostRevenue += revenue;

                dayRow.revenue += revenue;
                dayRow.cogs += cogs;
                if (!known) dayRow.unknownCostRevenue += revenue;

                cashierRow.revenue += revenue;

                const medKey = String(line.medicineId || line.name || 'unknown');
                if (!byMedicine.has(medKey)) {
                    byMedicine.set(medKey, {
                        medicineId: line.medicineId ? String(line.medicineId) : null,
                        medicineName: line.name || 'Unknown medicine',
                        revenue: 0,
                        cogs: 0,
                        unknownCostRevenue: 0,
                    });
                }
                const medRow = byMedicine.get(medKey);
                medRow.revenue += revenue;
                medRow.cogs += cogs;
                if (!known) medRow.unknownCostRevenue += revenue;

                const category = medsById.get(String(line.medicineId))?.category || 'Uncategorised';
                if (!byCategory.has(category)) {
                    byCategory.set(category, { category, revenue: 0, cogs: 0, unknownCostRevenue: 0 });
                }
                const catRow = byCategory.get(category);
                catRow.revenue += revenue;
                catRow.cogs += cogs;
                if (!known) catRow.unknownCostRevenue += revenue;
            }
        }

        // `costKnown: false` marks a row where NOTHING was costed. Its `profit`
        // would otherwise read as 100% margin — revenue minus a COGS of zero —
        // which is the single most misleading thing this endpoint could emit,
        // and is precisely the trap the top-level unknownCostRevenue figure
        // exists to avoid. Every consumer must render such a row as unknown
        // rather than as wildly profitable. A PARTLY costed row keeps its
        // numbers (they are real, just incomplete) and is flagged by its own
        // non-zero unknownCostRevenue.
        const finalise = (row) => {
            const revenue = round2(row.revenue);
            const cogs = round2(row.cogs);
            const profit = round2(revenue - cogs);
            const unknownCostRevenue = round2(row.unknownCostRevenue);
            return {
                ...row,
                revenue,
                cogs,
                unknownCostRevenue,
                profit,
                marginPercent: marginOf(profit, revenue),
                costKnown: !(revenue > 0 && unknownCostRevenue >= revenue),
            };
        };

        const medicineRows = [...byMedicine.values()].map(finalise);
        const categoryBreakdown = [...byCategory.values()]
            .map(finalise)
            // Costed rows first, then by profit — an uncosted row has no known
            // profit to rank on and must not sit at the top of the table.
            .sort((a, b) => (a.costKnown === b.costKnown ? b.profit - a.profit : (a.costKnown ? -1 : 1)));
        const dailyTrend = [...byDay.values()]
            .map(finalise)
            .sort((a, b) => a.date.localeCompare(b.date));

        totalRevenue = round2(totalRevenue);
        totalCOGS = round2(totalCOGS);
        const grossProfit = round2(totalRevenue - totalCOGS);

        // "Who sold what" — one row per cashier, revenue computed the exact
        // same way (lineRevenue, summed) as totalRevenue above, so the column
        // reconciles to the total exactly rather than approximately. Ranked
        // by revenue like every other breakdown here; "Online Orders" is not
        // pinned to any position, it simply competes on the same footing.
        const cashierBreakdown = [...byCashier.values()]
            .map((row) => {
                const revenue = round2(row.revenue);
                return {
                    ...row,
                    revenue,
                    avgTicket: row.salesCount > 0 ? round2(revenue / row.salesCount) : 0,
                    sharePercent: totalRevenue > 0 ? round2((revenue / totalRevenue) * 100) : 0,
                };
            })
            .sort((a, b) => b.revenue - a.revenue);

        res.json({
            success: true,
            data: {
                range: {
                    startDate: req.query.startDate || null,
                    endDate: req.query.endDate || null,
                },
                branchIds: branchIds.map(String),
                orderCount: orders.length,
                totalRevenue,
                totalCOGS,
                // Deliberately its own top-level figure. Folding it into gross
                // profit would report uncosted stock as pure margin, which is
                // the single most misleading thing this endpoint could do.
                unknownCostRevenue: round2(unknownCostRevenue),
                totalDiscounts: round2(totalDiscounts),
                grossProfit,
                grossMarginPercent: marginOf(grossProfit, totalRevenue),
                cashierBreakdown,
                // Ranked on profit, not revenue — a high-turnover, low-margin
                // line is not a top performer.
                // Both lists exclude rows with no cost data at all. An uncosted
                // medicine is not a top performer — its "profit" is just its
                // revenue with the cost missing — and it cannot be a loss
                // either. It is still present in medicineBreakdown below,
                // flagged, so it is surfaced rather than dropped.
                topProfitableItems: medicineRows
                    .filter((m) => m.costKnown && m.profit > 0)
                    .sort((a, b) => b.profit - a.profit)
                    .slice(0, 10),
                topLossItems: medicineRows
                    .filter((m) => m.costKnown && m.profit < 0)
                    .sort((a, b) => a.profit - b.profit)
                    .slice(0, 10),
                categoryBreakdown,
                medicineBreakdown: medicineRows.sort((a, b) => b.revenue - a.revenue),
                dailyTrend,
            },
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to build profit analytics' });
    }
});

/**
 * @swagger
 * /api/analytics/profit-by-branch:
 *   get:
 *     summary: Profit comparison across a CEO's branches
 *     tags: [Analytics]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Per-branch profit plus the top medicines across all branches }
 *       403: { description: CEO only }
 */
router.get('/profit-by-branch', protect, async (req, res) => {
    try {
        if (req.user.role !== 'ceo') {
            return res.status(403).json({ success: false, message: 'CEO only' });
        }

        const managers = await User.find({ parentId: req.user.id, role: 'pharmacist' })
            .select('_id name pharmacyName branchName')
            .lean();
        if (managers.length === 0) {
            return res.json({ success: true, data: { branches: [], topMedicines: [] } });
        }

        const filter = {
            branchId: { $in: managers.map((m) => m._id) },
            orderStatus: { $in: REVENUE_STATUSES },
        };
        const range = parseRange(req.query.startDate, req.query.endDate);
        if (range) filter.createdAt = range;

        const orders = await Order.find(filter)
            .select('items totalAmount subtotal discountAmount branchId')
            .lean();

        const byBranch = new Map(managers.map((m) => [String(m._id), {
            branchId: String(m._id),
            branchName: m.branchName || m.pharmacyName || m.name,
            revenue: 0,
            cogs: 0,
            unknownCostRevenue: 0,
        }]));
        const byMedicine = new Map();

        for (const order of orders) {
            const branchRow = byBranch.get(String(order.branchId));
            for (const line of order.items || []) {
                const revenue = lineRevenue(line, order);
                const known = line.costKnown === true;
                const cogs = known ? (Number(line.cogs) || 0) : 0;

                if (branchRow) {
                    branchRow.revenue += revenue;
                    branchRow.cogs += cogs;
                    if (!known) branchRow.unknownCostRevenue += revenue;
                }

                const key = String(line.medicineId || line.name || 'unknown');
                if (!byMedicine.has(key)) {
                    byMedicine.set(key, {
                        medicineName: line.name || 'Unknown medicine',
                        revenue: 0,
                        cogs: 0,
                        unknownCostRevenue: 0,
                    });
                }
                const medRow = byMedicine.get(key);
                medRow.revenue += revenue;
                medRow.cogs += cogs;
                if (!known) medRow.unknownCostRevenue += revenue;
            }
        }

        // Same rule as /profit: a row with nothing costed is flagged rather
        // than reported as 100% margin.
        const finalise = (row) => {
            const revenue = round2(row.revenue);
            const cogs = round2(row.cogs);
            const profit = round2(revenue - cogs);
            const unknownCostRevenue = round2(row.unknownCostRevenue);
            return {
                ...row,
                revenue,
                cogs,
                unknownCostRevenue,
                profit,
                marginPercent: marginOf(profit, revenue),
                costKnown: !(revenue > 0 && unknownCostRevenue >= revenue),
            };
        };
        // Costed rows rank on profit; anything wholly uncosted sorts last,
        // because its "profit" is just its revenue with the cost missing.
        const byKnownProfit = (a, b) =>
            (a.costKnown === b.costKnown ? b.profit - a.profit : (a.costKnown ? -1 : 1));

        res.json({
            success: true,
            data: {
                branches: [...byBranch.values()].map(finalise).sort(byKnownProfit),
                topMedicines: [...byMedicine.values()]
                    .map(finalise)
                    .sort(byKnownProfit)
                    .slice(0, 10),
            },
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to build branch profit comparison' });
    }
});

export default router;
