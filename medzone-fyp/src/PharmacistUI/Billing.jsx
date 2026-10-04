import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import billingService from '../services/billing.service';
import { useAuth } from '../context/AuthContext';
import api from '../services/api';
import { showToast } from '../utils/toastStore';

const Billing = () => {
    const navigate = useNavigate();
    const { user } = useAuth();
    const [billingInfo, setBillingInfo] = useState(null);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState('');
    const [revenueData, setRevenueData] = useState(null);
    const [revenueLoading, setRevenueLoading] = useState(true);
    const [revenueError, setRevenueError] = useState('');
    const [reportPeriod, setReportPeriod] = useState(''); // '' | 'week' | 'month' | 'year'
    const [periodLabel, setPeriodLabel] = useState('');
    const [startDate, setStartDate] = useState('');
    const [endDate, setEndDate] = useState('');

    // Prints a DOM node and removes it afterward. window.print() opens an async,
    // non-blocking print-preview UI in modern browsers, so removing the node
    // immediately after calling print() (rather than waiting for `afterprint`)
    // can race the browser's capture of it and produce a blank printout.
    const printAndCleanup = (node) => {
        const cleanup = () => {
            window.removeEventListener('afterprint', cleanup);
            if (node.parentNode) document.body.removeChild(node);
        };
        window.addEventListener('afterprint', cleanup);
        window.print();
        // Fallback in case `afterprint` never fires (some browsers/print-cancel paths)
        setTimeout(cleanup, 5000);
    };

    const formatDate = (d) => {
        if (!d) return 'N/A';
        const date = new Date(d);
        return isNaN(date.getTime()) ? 'N/A' : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    };

    const fetchBillingInfo = useCallback(async () => {
        try {
            const data = await billingService.getBillingInfo();
            setBillingInfo(data);
            setError('');
        } catch (err) {
            setError('Failed to load billing information');
            console.error(err);
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, []);

    useEffect(() => {
        fetchBillingInfo();
    }, [fetchBillingInfo]);

    useEffect(() => {
        const fetchRevenue = async (params) => {
            try {
                const res = await api.get('/orders/pharmacy/revenue', { params });
                setRevenueData(res.data.data);
                setPeriodLabel(res.data.data?.period?.label || '');
                setRevenueError('');
            } catch (err) {
                console.error('Revenue fetch failed', err);
                setRevenueError(err?.response?.data?.message || 'Failed to load revenue data.');
            } finally {
                setRevenueLoading(false);
            }
        };
        // Initial load: no filter (backward compatible — all-time view)
        fetchRevenue();
    }, []);

    const handleRefresh = () => {
        setRefreshing(true);
        fetchBillingInfo();
    };

    const fetchFilteredRevenue = async (params, periodKey = '') => {
        setRevenueLoading(true);
        setReportPeriod(periodKey);
        try {
            const res = await api.get('/orders/pharmacy/revenue', { params });
            setRevenueData(res.data.data);
            setPeriodLabel(res.data.data?.period?.label || '');
            setRevenueError('');
        } catch (err) {
            console.error('Revenue fetch failed', err);
            const msg = err?.response?.data?.message || 'Failed to load revenue data';
            setRevenueError(msg);
            showToast({ title: msg, variant: 'warning' });
        } finally {
            setRevenueLoading(false);
        }
    };

    const applyPeriod = (key) => {
        fetchFilteredRevenue({ period: key }, key);
    };

    const applyDateRange = () => {
        if (!startDate || !endDate) {
            showToast({ title: 'Please select both start and end dates.', variant: 'warning' });
            return;
        }
        if (startDate > endDate) {
            showToast({ title: 'Start date must be on or before end date.', variant: 'warning' });
            return;
        }
        fetchFilteredRevenue({ startDate, endDate });
    };

    const getFilteredRevenue = () => {
        // The backend's `breakdown` (day-level buckets scoped exactly to the
        // requested period — "Last 7 Days" for week, "Last 30 Days" for month)
        // is the real per-period data. Use it whenever it's available instead
        // of the coarser monthly aggregation below, which has no way to
        // distinguish "this week" from "this month".
        if (revenueData?.breakdown?.length > 0 && (reportPeriod === 'week' || reportPeriod === 'month')) {
            const amount = revenueData.breakdown.reduce((sum, b) => sum + (b.revenue || 0), 0);
            const months = revenueData.breakdown.map(b => ({ month: b.label, amount: b.revenue }));
            return { amount, months };
        }

        if (!revenueData?.monthlyRevenue) return { amount: 0, orders: 0 };

        const now = new Date();
        let filteredMonths = [];

        if (reportPeriod === 'month') {
            const currentMonth = now.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
            filteredMonths = revenueData.monthlyRevenue.filter(m => m.month === currentMonth);
        } else if (reportPeriod === 'year') {
            filteredMonths = revenueData.monthlyRevenue; // all 6 months returned by backend
        }
        // No 'week' branch here: without day-level data (i.e. no breakdown),
        // there's nothing to honestly bucket by week — returning 0 is more
        // truthful than silently substituting the whole month's total.

        const amount = filteredMonths.reduce((sum, m) => sum + (m.amount || 0), 0);
        return { amount, months: filteredMonths };
    };

    const downloadRevenueReport = () => {
        // Prefer the filtered breakdown; fall back to monthly aggregation (legacy)
        const breakdown = revenueData?.breakdown || [];
        const hasBreakdown = breakdown.length > 0;
        const rows = hasBreakdown
            ? breakdown.map(b => ({ label: b.label, amount: b.revenue }))
            : getFilteredRevenue().months;
        const amount = hasBreakdown
            ? breakdown.reduce((s, b) => s + (b.revenue || 0), 0)
            : getFilteredRevenue().amount;
        const periodText = reportPeriod === 'week' ? 'Weekly'
            : reportPeriod === 'month' ? 'Monthly'
            : reportPeriod === 'year' ? 'Yearly'
            : (periodLabel || 'Custom Range');
        const now = new Date();
        const reportDate = now.toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' });

        const html = `
            <div style="max-width:700px;margin:40px auto;font-family:system-ui,Segoe UI,sans-serif;padding:40px;border:1px solid #e5e7eb;border-radius:8px;">
                <div style="text-align:center;margin-bottom:30px;">
                    <h1 style="color:#10b981;font-size:28px;margin:0;font-weight:800;">MEDZONE</h1>
                    <p style="color:#6b7280;margin:4px 0 0;font-size:14px;">Pharmacy Revenue Report</p>
                    <p style="color:#9ca3af;margin:8px 0 0;font-size:12px;">Generated on ${reportDate}</p>
                </div>

                <div style="background:#f9fafb;padding:20px;border-radius:8px;margin-bottom:24px;text-align:center;">
                    <p style="color:#9ca3af;font-size:12px;margin:0 0 8px;text-transform:uppercase;letter-spacing:1px;">${periodText} Revenue</p>
                    <p style="color:#059669;font-size:36px;margin:0;font-weight:800;">Rs. ${amount.toLocaleString()}</p>
                </div>

                <table style="width:100%;border-collapse:collapse;margin-bottom:24px;">
                    <thead>
                        <tr style="border-bottom:2px solid #e5e7eb;">
                            <th style="text-align:left;padding:10px 0;font-size:12px;color:#6b7280;text-transform:uppercase;">Period</th>
                            <th style="text-align:right;padding:10px 0;font-size:12px;color:#6b7280;text-transform:uppercase;">Amount (Rs)</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${rows.map(m => `
                            <tr style="border-bottom:1px solid #f3f4f6;">
                                <td style="padding:12px 0;font-weight:500;color:#374151;">${m.label || m.month}</td>
                                <td style="padding:12px 0;text-align:right;font-weight:700;color:#111827;">${(m.amount||0).toLocaleString()}</td>
                            </tr>
                        `).join('')}
                        <tr style="border-top:2px solid #e5e7eb;">
                            <td style="padding:14px 0;font-weight:700;color:#111827;">Total</td>
                            <td style="padding:14px 0;text-align:right;font-weight:800;font-size:18px;color:#059669;">Rs. ${amount.toLocaleString()}</td>
                        </tr>
                    </tbody>
                </table>

                <div style="background:#f0fdf4;border:1px solid #bbf7d0;padding:16px;border-radius:8px;margin-bottom:20px;">
                    <p style="color:#065f46;font-size:13px;margin:0;font-weight:600;">Tax Information</p>
                    <p style="color:#6b7280;font-size:12px;margin:8px 0 0;">This report is generated for tax filing and accounting purposes. All amounts are in Pakistani Rupees (Rs).</p>
                </div>

                <div style="display:flex;justify-content:space-between;margin-top:30px;padding-top:20px;border-top:1px solid #e5e7eb;font-size:12px;color:#9ca3af;">
                    <div>
                        <p style="margin:0;font-weight:600;color:#374151;">${user?.pharmacyName || 'Pharmacy'}</p>
                        <p style="margin:4px 0 0;">${user?.name || 'Pharmacist'}</p>
                    </div>
                    <div style="text-align:right;">
                        <p style="margin:0;">MedZone Pharmacy Network</p>
                        <p style="margin:4px 0 0;">support@medzone.pk</p>
                    </div>
                </div>
            </div>
        `;

        const printDiv = document.createElement('div');
        printDiv.id = 'revenue-report';
        printDiv.innerHTML = html;
        document.body.appendChild(printDiv);
        printAndCleanup(printDiv);
    };

    const downloadInvoice = (payment) => {
        const invoiceId = 'INV-' + Date.now();
        const dateStr = formatDate(payment.paymentDate || payment.date || payment.createdAt);
        const amount = payment.amount || payment.plan?.amount || '0';
        const desc = payment.description || payment.plan?.name || 'Subscription';

        const html = `
            <div style="max-width:600px;margin:40px auto;font-family:system-ui,Segoe UI,sans-serif;padding:40px;border:1px solid #e5e7eb;border-radius:8px;">
                <div style="text-align:center;margin-bottom:30px;">
                    <h1 style="color:#10b981;font-size:28px;margin:0;font-weight:800;">MEDZONE</h1>
                    <p style="color:#6b7280;margin:4px 0 0;font-size:14px;">Pharmacy Subscription Invoice</p>
                </div>
                <div style="display:flex;justify-content:space-between;margin-bottom:30px;">
                    <div>
                        <p style="color:#9ca3af;font-size:12px;margin:0 0 4px;">Invoice #</p>
                        <p style="font-weight:700;margin:0;color:#111827;">${invoiceId}</p>
                    </div>
                    <div style="text-align:right;">
                        <p style="color:#9ca3af;font-size:12px;margin:0 0 4px;">Date</p>
                        <p style="font-weight:700;margin:0;color:#111827;">${dateStr}</p>
                    </div>
                </div>
                <div style="background:#f9fafb;padding:16px;border-radius:8px;margin-bottom:20px;">
                    <p style="color:#9ca3af;font-size:12px;margin:0 0 4px;">Billed To</p>
                    <p style="font-weight:600;margin:0;color:#111827;">${user?.name || 'Pharmacist'}</p>
                    <p style="color:#6b7280;margin:4px 0 0;font-size:13px;">${user?.pharmacyName || ''}</p>
                </div>
                <table style="width:100%;border-collapse:collapse;margin-bottom:20px;">
                    <thead>
                        <tr style="border-bottom:2px solid #e5e7eb;">
                            <th style="text-align:left;padding:10px 0;font-size:12px;color:#6b7280;text-transform:uppercase;">Description</th>
                            <th style="text-align:right;padding:10px 0;font-size:12px;color:#6b7280;text-transform:uppercase;">Amount</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr style="border-bottom:1px solid #f3f4f6;">
                            <td style="padding:14px 0;font-weight:500;color:#374151;">${desc}</td>
                            <td style="padding:14px 0;text-align:right;font-weight:700;color:#111827;">Rs. ${amount}</td>
                        </tr>
                    </tbody>
                    <tfoot>
                        <tr>
                            <td style="padding:14px 0;font-weight:700;color:#111827;">Total</td>
                            <td style="padding:14px 0;text-align:right;font-weight:800;font-size:16px;color:#111827;">Rs. ${amount}</td>
                        </tr>
                    </tfoot>
                </table>
                <div style="text-align:center;padding-top:20px;border-top:1px solid #e5e7eb;">
                    <p style="color:#10b981;font-weight:700;margin:0;font-size:16px;">✓ Paid</p>
                    <p style="color:#9ca3af;font-size:12px;margin-top:8px;">Thank you for your subscription!</p>
                </div>
            </div>
        `;

        const printDiv = document.createElement('div');
        printDiv.id = 'invoice-print';
        printDiv.innerHTML = html;
        document.body.appendChild(printDiv);
        printAndCleanup(printDiv);
    };

    if (loading) {
        return (
            <div className="billing-page">
                <div className="billing-container">
                <div className="card-header-bar">
                    <div>
                        <h1 className="page-title">Billing & Subscription</h1>
                        <p className="page-subtitle">Manage your plan, payment history, and invoices</p>
                        <div className="accent-line"></div>
                    </div>
                </div>
                <div className="top-grid">
                    {[1, 2].map((i) => (
                        <div className="card plan-card" key={i}>
                            <div className="skeleton-block" style={{ width: '80px', height: '12px', margin: '0 auto 16px' }}></div>
                            <div className="skeleton-block" style={{ width: '140px', height: '28px', margin: '0 auto 16px' }}></div>
                            <div className="skeleton-block" style={{ width: '90px', height: '24px', borderRadius: '999px', margin: '0 auto 16px' }}></div>
                            <div className="skeleton-block" style={{ width: '160px', height: '14px', margin: '0 auto 20px' }}></div>
                            <div className="skeleton-block" style={{ width: '140px', height: '44px', borderRadius: '10px', margin: '0 auto' }}></div>
                        </div>
                    ))}
                </div>
                <div className="table-container">
                    <div className="skeleton-block" style={{ width: '180px', height: '20px', margin: '20px' }}></div>
                    {[1, 2, 3].map((i) => (
                        <div key={i} className="skeleton-row">
                            <div className="skeleton-block" style={{ width: '90px', height: '14px' }}></div>
                            <div className="skeleton-block" style={{ width: '140px', height: '14px' }}></div>
                            <div className="skeleton-block" style={{ width: '80px', height: '14px' }}></div>
                            <div className="skeleton-block" style={{ width: '70px', height: '22px', borderRadius: '999px' }}></div>
                            <div className="skeleton-block" style={{ width: '90px', height: '30px', borderRadius: '6px' }}></div>
                        </div>
                    ))}
                </div>
                </div>
                <style>{`
                    .billing-page { background: #f0f2f5; min-height: 100vh; padding: 24px; }
                    .billing-container { width: 100%; max-width: none; padding: 0 48px; display: flex; flex-direction: column; gap: 24px; }
                    .card-header-bar { background: white; border-bottom: 1px solid #e5e7eb; padding: 20px 24px; border-radius: 12px; box-shadow: 0 1px 3px rgba(0,0,0,0.04); margin-bottom: 0; width: 100%; display: flex; justify-content: space-between; align-items: center; }
                    .page-title { font-size: 22px; font-weight: 700; color: #111827; margin: 0; }
                    .page-subtitle { font-size: 13px; color: #6b7280; margin-top: 4px; }
                    .accent-line { width: 40px; height: 3px; background: #10b981; border-radius: 2px; margin-top: 8px; }
                    .top-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; width: 100%; }
                    @media (max-width: 900px) { .top-grid { grid-template-columns: 1fr; justify-items: center; } }
                    .card { background: white; border-radius: 16px; border: 1px solid #e5e7eb; box-shadow: 0 4px 12px rgba(0,0,0,0.06); overflow: hidden; }
                    .plan-card { width: 100%; max-width: none; padding: 32px; text-align: center; }
                    @media (max-width: 900px) { .plan-card { width: 100%; max-width: 400px; } }
                    .table-container { background: white; border-radius: 12px; border: 1px solid #e5e7eb; box-shadow: 0 1px 3px rgba(0,0,0,0.04); overflow: hidden; padding: 20px; width: 100%; }
                    .skeleton-block { background: #e5e7eb; border-radius: 4px; animation: billing-pulse 1.5s ease-in-out infinite; }
                    .skeleton-row { display: grid; grid-template-columns: 1fr 1.5fr 1fr 1fr 1fr; gap: 16px; padding: 14px 0; border-bottom: 1px solid #f3f4f6; align-items: center; }
                    @keyframes billing-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }
                    @media (max-width: 768px) { .billing-container { padding: 0 16px; } .skeleton-row { grid-template-columns: 1fr 1fr; } }
                `}</style>
            </div>
        );
    }

    const isActive = billingInfo?.subscriptionStatus === 'active';
    const planName = billingInfo?.subscriptionPlan === 'yearly' ? 'Annual' : 'Basic Monthly';
    const expiryDate = billingInfo?.subscriptionExpiry || billingInfo?.expiryDate;

    // Build payment history — prefer server data, else derive from active subscription
    const paymentHistory = (billingInfo?.paymentHistory && billingInfo.paymentHistory.length > 0)
        ? billingInfo.paymentHistory
        : (isActive
            ? [{
                date: new Date().toISOString(),
                description: `${planName} Subscription`,
                amount: billingInfo?.subscriptionPlan === 'yearly' ? 25000 : 1000,
                status: 'COMPLETED',
            }]
            : []);

    const getStatusClass = (status) => {
        const s = (status || '').toUpperCase();
        if (s === 'COMPLETED' || s === 'PAID' || s === 'ACTIVE') return 'badge-success';
        if (s === 'PENDING') return 'badge-amber';
        if (s === 'FAILED' || s === 'REJECTED' || s === 'CANCELLED') return 'badge-red';
        return 'badge-gray';
    };

    return (
        <div className="billing-page">
            <div className="billing-container">
            {/* ── Header Bar ── */}
            <div className="card-header-bar">
                <div>
                    <h1 className="page-title">Billing & Subscription</h1>
                    <p className="page-subtitle">Manage your plan, payment history, and invoices</p>
                    <div className="accent-line"></div>
                </div>
                <button
                    className="btn-outline"
                    onClick={handleRefresh}
                    disabled={refreshing}
                >
                    {refreshing ? 'Refreshing...' : '🔄 Refresh'}
                </button>
            </div>

            {error && (
                <div className="error-banner">
                    {error}
                </div>
            )}

            {/* ── Top Row: Current Plan + Payment Method ── */}
            <div className="top-grid">
                {/* Card A: Current Plan */}
                <div className="card plan-card">
                    <div className="plan-label">Current Plan</div>
                    {isActive ? (
                        <>
                            <div className="plan-name">{planName}</div>
                            <div>
                                <span className="badge badge-success">Active</span>
                            </div>
                            <div className="plan-expiry">
                                Expires on: {formatDate(expiryDate)}
                            </div>
                            <div className="subscribed-text">
                                <span className="check-icon">✓</span> Subscribed
                            </div>
                            <button className="btn-green" onClick={() => navigate('/pharmacist/subscription')}>
                                Upgrade Plan
                            </button>
                        </>
                    ) : (
                        <>
                            <div className="plan-name free-plan">Free Plan</div>
                            <div>
                                <span className="badge badge-gray">Inactive</span>
                            </div>
                            <div className="plan-expiry">
                                Expires on: {formatDate(expiryDate)}
                            </div>
                            <button className="btn-green" onClick={() => navigate('/pharmacist/subscription')}>
                                Subscribe Now
                            </button>
                        </>
                    )}
                </div>

                {/* Card B: Revenue Overview */}
                <div className="card plan-card">
                    <div className="plan-label">Revenue Overview</div>
                    <div style={{ fontSize: '13px', color: '#6b7280', marginBottom: '20px' }}>
                        Your pharmacy earnings from medicine sales
                    </div>

                    {revenueLoading ? (
                        <div>Loading...</div>
                    ) : revenueError ? (
                        <div style={{ color: '#dc2626', background: '#fee2e2', border: '1px solid #fecaca', borderRadius: '10px', padding: '16px', textAlign: 'center' }}>
                            {revenueError}
                        </div>
                    ) : revenueData?.totalOrders > 0 ? (
                        <>
                            {/* 2x2 Grid */}
                            <div style={{
                                display: 'grid',
                                gridTemplateColumns: '1fr 1fr',
                                gap: '12px',
                                marginBottom: '16px'
                            }}>
                                <div style={{ background: '#f0fdf4', borderRadius: '10px', padding: '16px', textAlign: 'center' }}>
                                    <div style={{ fontSize: '11px', color: '#9ca3af', textTransform: 'uppercase', marginBottom: '4px' }}>Total Revenue</div>
                                    <div style={{ fontSize: '20px', fontWeight: '800', color: '#059669' }}>Rs. {revenueData.totalRevenue?.toLocaleString() || 0}</div>
                                </div>
                                <div style={{ background: '#f0fdf4', borderRadius: '10px', padding: '16px', textAlign: 'center' }}>
                                    <div style={{ fontSize: '11px', color: '#9ca3af', textTransform: 'uppercase', marginBottom: '4px' }}>Total Orders</div>
                                    <div style={{ fontSize: '20px', fontWeight: '800', color: '#111827' }}>{revenueData.totalOrders || 0}</div>
                                </div>
                                <div style={{ background: '#eff6ff', borderRadius: '10px', padding: '16px', textAlign: 'center' }}>
                                    <div style={{ fontSize: '11px', color: '#9ca3af', textTransform: 'uppercase', marginBottom: '4px' }}>COD</div>
                                    <div style={{ fontSize: '16px', fontWeight: '700', color: '#1e40af' }}>Rs. {revenueData.codRevenue?.toLocaleString() || 0}</div>
                                </div>
                                <div style={{ background: '#eff6ff', borderRadius: '10px', padding: '16px', textAlign: 'center' }}>
                                    <div style={{ fontSize: '11px', color: '#9ca3af', textTransform: 'uppercase', marginBottom: '4px' }}>Online</div>
                                    <div style={{ fontSize: '16px', fontWeight: '700', color: '#1e40af' }}>Rs. {revenueData.onlineRevenue?.toLocaleString() || 0}</div>
                                </div>
                            </div>

                            {/* Pending badge */}
                            {revenueData.pendingOrders > 0 && (
                                <div style={{
                                    display: 'inline-block',
                                    background: '#fef3c7',
                                    color: '#92400e',
                                    fontSize: '12px',
                                    fontWeight: '600',
                                    padding: '4px 12px',
                                    borderRadius: '999px',
                                    marginBottom: '16px',
                                    cursor: 'pointer'
                                }} onClick={() => navigate('/pharmacist/orders')}>
                                    {revenueData.pendingOrders} pending order{revenueData.pendingOrders > 1 ? 's' : ''}
                                </div>
                            )}

                            {/* Time Period Selector */}
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '16px', justifyContent: 'center' }}>
                                {[
                                    { key: 'week', label: 'This Week' },
                                    { key: 'month', label: 'This Month' },
                                    { key: 'year', label: 'This Year' }
                                ].map(period => (
                                    <button
                                        key={period.key}
                                        onClick={() => applyPeriod(period.key)}
                                        disabled={revenueLoading}
                                        style={{
                                            padding: '6px 14px',
                                            borderRadius: '999px',
                                            fontSize: '12px',
                                            fontWeight: '600',
                                            border: 'none',
                                            cursor: 'pointer',
                                            background: reportPeriod === period.key ? '#10b981' : '#f3f4f6',
                                            color: reportPeriod === period.key ? '#ffffff' : '#4b5563',
                                            transition: 'all 0.15s ease',
                                            opacity: revenueLoading ? 0.6 : 1
                                        }}
                                        onMouseEnter={(e) => {
                                            if (reportPeriod !== period.key) {
                                                e.target.style.background = '#e5e7eb';
                                            }
                                        }}
                                        onMouseLeave={(e) => {
                                            if (reportPeriod !== period.key) {
                                                e.target.style.background = '#f3f4f6';
                                            }
                                        }}
                                    >
                                        {period.label}
                                    </button>
                                ))}
                            </div>

                            {/* Custom Date Range */}
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center',
                                justifyContent: 'center', marginBottom: '16px', padding: '10px',
                                background: '#f9fafb', borderRadius: '10px', border: '1px solid #e5e7eb' }}>
                                <label style={{ fontSize: '12px', color: '#6b7280', fontWeight: 600 }}>From</label>
                                <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)}
                                    style={{ padding: '6px 8px', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '12px' }} />
                                <label style={{ fontSize: '12px', color: '#6b7280', fontWeight: 600 }}>To</label>
                                <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)}
                                    style={{ padding: '6px 8px', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '12px' }} />
                                <button onClick={applyDateRange} disabled={revenueLoading}
                                    className="btn-outline" style={{ padding: '6px 14px', fontSize: '12px' }}>
                                    Apply
                                </button>
                            </div>

                            {/* Active filter label */}
                            {periodLabel && (
                                <div style={{ textAlign: 'center', fontSize: '13px', fontWeight: 600,
                                    color: '#10b981', marginBottom: '16px' }}>
                                    📅 {periodLabel}
                                </div>
                            )}
                        </>
                    ) : (
                        <div style={{ color: '#6b7280', fontSize: '14px', marginBottom: '20px' }}>
                            No sales yet. Start by adding medicines and accepting orders!
                        </div>
                    )}

                    {/* Buttons */}
                    <div style={{ display: 'flex', gap: '12px' }}>
                        <button
                            className="btn-outline"
                            onClick={() => navigate('/pharmacist/orders')}
                            style={{ flex: 1 }}
                        >
                            View Orders
                        </button>
                        <button
                            className="btn-green"
                            onClick={downloadRevenueReport}
                            style={{ flex: 1, marginTop: 0 }}
                        >
                            ⬇ Download Report
                        </button>
                    </div>
                </div>
            </div>

            {/* ── Payment History ── */}
            <div className="payment-history-section">
                <h2 className="section-title">Payment History</h2>
                <div className="table-container">
                    {paymentHistory.length > 0 ? (
                        <table>
                            <thead>
                                <tr>
                                    <th>Date</th>
                                    <th>Description</th>
                                    <th>Amount</th>
                                    <th>Status</th>
                                    <th>Invoice</th>
                                </tr>
                            </thead>
                            <tbody>
                                {paymentHistory.map((payment, index) => {
                                    const payDate = payment.paymentDate || payment.date || payment.createdAt;
                                    const payDesc = payment.description || payment.plan?.name || 'Subscription';
                                    const payAmount = payment.amount || payment.plan?.amount || 0;
                                    const payStatus = payment.status || 'COMPLETED';
                                    return (
                                        <tr key={index}>
                                            <td className="date-cell">{formatDate(payDate)}</td>
                                            <td className="desc-cell">{payDesc}</td>
                                            <td className="amount">Rs. {Number(payAmount).toLocaleString()}</td>
                                            <td>
                                                <span className={`badge ${getStatusClass(payStatus)}`}>{payStatus}</span>
                                            </td>
                                            <td>
                                                <button className="btn-sm" onClick={() => downloadInvoice(payment)}>
                                                    <span className="download-icon">⬇</span> Download
                                                </button>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    ) : (
                        <div className="empty-state">
                            <div className="empty-icon">📄</div>
                            <div className="empty-title">No payment history yet</div>
                            <div className="empty-text">Your invoices will appear here after your first payment.</div>
                        </div>
                    )}
                </div>
            </div>
            </div>

            {/* ── Scoped CSS ── */}
            <style>{`
                .billing-page {
                    background: #f0f2f5;
                    min-height: 100vh;
                    padding: 24px;
                    box-sizing: border-box;
                }

                .billing-container {
                    width: 100%;
                    max-width: none;
                    padding: 0 48px;
                    display: flex;
                    flex-direction: column;
                    gap: 24px;
                }

                /* ── Header Bar ── */
                .card-header-bar {
                    background: white;
                    border-bottom: 1px solid #e5e7eb;
                    padding: 20px 24px;
                    border-radius: 12px;
                    box-shadow: 0 1px 3px rgba(0,0,0,0.04);
                    margin-bottom: 0;
                    width: 100%;
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                }

                .page-title {
                    font-size: 22px;
                    font-weight: 700;
                    color: #111827;
                    margin: 0;
                }

                .page-subtitle {
                    font-size: 13px;
                    color: #6b7280;
                    margin-top: 4px;
                }

                .accent-line {
                    width: 40px;
                    height: 3px;
                    background: #10b981;
                    border-radius: 2px;
                    margin-top: 8px;
                }

                .btn-outline {
                    background: white;
                    border: 1px solid #10b981;
                    color: #10b981;
                    padding: 12px 32px;
                    border-radius: 10px;
                    font-weight: 600;
                    font-size: 14px;
                    cursor: pointer;
                    transition: all 0.15s ease;
                    white-space: nowrap !important;
                    word-break: normal !important;
                    overflow-wrap: normal !important;
                    text-align: center;
                    display: block;
                    width: 100%;
                }

                .btn-outline:hover {
                    background: #ecfdf5;
                }

                .btn-outline:disabled {
                    opacity: 0.6;
                    cursor: not-allowed;
                }

                .card-header-bar .btn-outline {
                    width: auto;
                }

                .error-banner {
                    background: #fee2e2;
                    color: #991b1b;
                    border: 1px solid #fecaca;
                    border-radius: 10px;
                    padding: 12px 16px;
                    font-size: 14px;
                    font-weight: 500;
                    margin-bottom: 20px;
                }

                /* ── Top Grid ── */
                .top-grid {
                    display: grid;
                    grid-template-columns: 1fr 1fr;
                    gap: 24px;
                    width: 100%;
                }

                @media (max-width: 900px) {
                    .top-grid {
                        grid-template-columns: 1fr;
                        justify-items: center;
                    }
                }

                .card {
                    background: white;
                    border-radius: 16px;
                    border: 1px solid #e5e7eb;
                    box-shadow: 0 4px 12px rgba(0,0,0,0.06);
                    overflow: hidden;
                }

                .plan-card {
                    width: 100%;
                    max-width: none;
                    padding: 32px;
                    text-align: center;
                }

                @media (max-width: 900px) {
                    .plan-card {
                        width: 100%;
                        max-width: 400px;
                    }
                }

                .plan-label {
                    font-size: 11px;
                    color: #9ca3af;
                    text-transform: uppercase;
                    letter-spacing: 1px;
                    font-weight: 600;
                }

                .plan-name {
                    font-size: 28px;
                    font-weight: 800;
                    color: #111827;
                    margin: 8px 0;
                    white-space: nowrap;
                    overflow: hidden;
                    text-overflow: ellipsis;
                }

                .plan-name.free-plan {
                    color: #9ca3af;
                }

                .badge {
                    font-size: 12px;
                    font-weight: 600;
                    padding: 4px 14px;
                    border-radius: 999px;
                    display: inline-block;
                }

                .badge-success {
                    background: #d1fae5;
                    color: #065f46;
                }

                .badge-gray {
                    background: #f3f4f6;
                    color: #4b5563;
                }

                .badge-amber {
                    background: #fef3c7;
                    color: #92400e;
                }

                .badge-red {
                    background: #fee2e2;
                    color: #991b1b;
                }

                .plan-expiry {
                    font-size: 14px;
                    color: #4b5563;
                    margin-top: 12px;
                }

                .subscribed-text {
                    color: #10b981;
                    font-size: 13px;
                    margin-top: 8px;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    gap: 4px;
                }

                .check-icon {
                    font-weight: 700;
                }

                .btn-green {
                    background: linear-gradient(135deg, #10b981, #059669);
                    color: white;
                    padding: 12px 32px;
                    border-radius: 10px;
                    font-weight: 700;
                    font-size: 14px;
                    margin-top: 20px;
                    border: none;
                    cursor: pointer;
                    box-shadow: 0 4px 12px rgba(16,185,129,0.25);
                    transition: all 0.15s ease;
                    white-space: nowrap !important;
                    word-break: normal !important;
                    overflow-wrap: normal !important;
                    text-align: center;
                    display: block;
                    width: 100%;
                }

                .btn-green:hover {
                    filter: brightness(1.1);
                    transform: translateY(-1px);
                }

                .payment-method-text {
                    color: #6b7280;
                    font-size: 14px;
                    margin: 16px 0 0;
                    line-height: 1.6;
                }

                /* ── Payment History ── */
                .payment-history-section {
                    margin-top: 8px;
                    width: 100%;
                }

                .section-title {
                    font-size: 18px;
                    font-weight: 700;
                    color: #111827;
                    margin-bottom: 16px;
                }

                .table-container {
                    background: white;
                    border-radius: 12px;
                    border: 1px solid #e5e7eb;
                    box-shadow: 0 1px 3px rgba(0,0,0,0.04);
                    overflow: hidden;
                    width: 100%;
                }

                table {
                    width: 100%;
                    border-collapse: collapse;
                }

                th {
                    background: #f9fafb;
                    border-bottom: 1px solid #e5e7eb;
                    padding: 12px 20px;
                    font-size: 11px;
                    color: #6b7280;
                    font-weight: 600;
                    text-transform: uppercase;
                    letter-spacing: 0.5px;
                    text-align: left;
                }

                td {
                    padding: 14px 20px;
                    border-bottom: 1px solid #f3f4f6;
                    font-size: 14px;
                }

                tr:last-child td {
                    border-bottom: none;
                }

                .date-cell {
                    color: #6b7280;
                    white-space: nowrap;
                }

                .desc-cell {
                    font-weight: 500;
                    color: #374151;
                }

                .amount {
                    font-weight: 700;
                    color: #111827;
                    white-space: nowrap;
                }

                .btn-sm {
                    background: white;
                    border: 1px solid #d1d5db;
                    color: #374151;
                    padding: 6px 14px;
                    border-radius: 6px;
                    font-size: 12px;
                    font-weight: 500;
                    cursor: pointer;
                    transition: all 0.15s ease;
                    display: inline-flex;
                    align-items: center;
                    gap: 4px;
                }

                .btn-sm:hover {
                    background: #f9fafb;
                    border-color: #9ca3af;
                }

                .download-icon {
                    font-size: 11px;
                }

                /* ── Empty State ── */
                .empty-state {
                    padding: 64px 24px;
                    text-align: center;
                }

                .empty-icon {
                    font-size: 48px;
                    margin-bottom: 16px;
                    opacity: 0.4;
                }

                .empty-title {
                    font-size: 16px;
                    color: #374151;
                    font-weight: 600;
                    margin-bottom: 8px;
                }

                .empty-text {
                    font-size: 14px;
                    color: #9ca3af;
                }

                /* ── Skeleton ── */
                .skeleton-block {
                    background: #e5e7eb;
                    border-radius: 4px;
                    animation: billing-pulse 1.5s ease-in-out infinite;
                }

                .skeleton-row {
                    display: grid;
                    grid-template-columns: 1fr 1.5fr 1fr 1fr 1fr;
                    gap: 16px;
                    padding: 14px 20px;
                    border-bottom: 1px solid #f3f4f6;
                    align-items: center;
                }

                @keyframes billing-pulse {
                    0%, 100% { opacity: 1; }
                    50% { opacity: 0.5; }
                }

                /* ── Print ── */
                @media print {
                    body > * { display: none !important; }
                    #invoice-print { display: block !important; }
                    #revenue-report { display: block !important; }
                }

                /* ── Responsive ── */
                @media (max-width: 768px) {
                    .billing-page {
                        padding: 16px;
                    }

                    .billing-container {
                        padding: 0 16px;
                    }

                    .card-header-bar {
                        padding: 16px;
                        flex-direction: column;
                        align-items: flex-start;
                        gap: 12px;
                    }

                    .plan-card {
                        padding: 24px;
                    }

                    th, td {
                        padding: 12px 14px;
                    }

                    .skeleton-row {
                        grid-template-columns: 1fr 1fr;
                    }
                }

                @media (max-width: 480px) {
                    .billing-page {
                        padding: 12px;
                    }

                    .card-header-bar {
                        padding: 14px;
                    }

                    .page-title {
                        font-size: 18px;
                    }

                    .plan-name {
                        font-size: 24px;
                    }

                    .table-container {
                        overflow-x: auto;
                    }

                    table {
                        min-width: 600px;
                    }
                }
            `}</style>
        </div>
    );
};

export default Billing;