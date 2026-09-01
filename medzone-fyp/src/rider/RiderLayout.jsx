import { useEffect, useState, useSyncExternalStore } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import riderService from '../services/rider.service';
import {
    getRiderState,
    subscribe,
    setRiderState,
    refreshRiderState,
} from './riderStore';
import './rider.css';

// Data-driven like PharmacistNav's `links` array, so the bar is one map() rather
// than five near-identical blocks.
const NAV = [
    { to: '/rider/home', icon: 'bi-geo-alt-fill', label: 'Home' },
    { to: '/rider/orders', icon: 'bi-box-seam', label: 'Orders' },
    { to: '/rider/payments', icon: 'bi-cash-coin', label: 'Payments' },
    { to: '/rider/profile', icon: 'bi-person-circle', label: 'Profile' },
    { to: '/rider/support', icon: 'bi-life-preserver', label: 'Support' },
];

export default function RiderLayout() {
    const { user, logout } = useAuth();
    const { unreadNotifCount } = useSocket();
    const navigate = useNavigate();
    const rider = useSyncExternalStore(subscribe, getRiderState);

    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [showClockOut, setShowClockOut] = useState(false);
    const [money, setMoney] = useState({ codOwed: 0, capReached: false, isOverdue: false });

    useEffect(() => {
        if (!rider.loaded) refreshRiderState();
    }, [rider.loaded]);

    // The COD banner has to be visible from every tab, not just Payments — it is
    // the reason a rider stops receiving cash orders, and they need to know that
    // wherever they happen to be looking.
    useEffect(() => {
        let active = true;
        const load = async () => {
            try {
                const res = await riderService.getPayments();
                if (active && res?.data?.today) setMoney(res.data.today);
            } catch {
                // Non-fatal: the banner simply stays hidden.
            }
        };
        load();
        const timer = setInterval(load, 60000);
        return () => {
            active = false;
            clearInterval(timer);
        };
    }, []);

    const isOnline = rider.riderStatus === 'online' || rider.riderStatus === 'on-delivery';

    const toggleOnline = async () => {
        setBusy(true);
        setError('');
        try {
            if (!isOnline) {
                // Going online needs an open shift; start one in the same tap
                // rather than making the rider find a separate clock-in button.
                if (!rider.isActive) {
                    const res = await riderService.clockIn();
                    setRiderState({ isActive: true, clockIn: res.data?.shiftStart || new Date().toISOString() });
                }
                await riderService.setStatus('online');
                setRiderState({ riderStatus: 'online' });
            } else {
                await riderService.setStatus('offline');
                setRiderState({ riderStatus: 'offline' });
            }
        } catch (err) {
            setError(err.message || 'Could not change your status');
        } finally {
            setBusy(false);
        }
    };

    const doLogout = async () => {
        await logout();
        navigate('/login');
    };

    // A rider must close their shift before leaving, or it runs open indefinitely
    // and the COD deadline never starts. Same guard the cashier layout applies.
    const handleLogout = () => {
        if (rider.isActive) {
            setShowClockOut(true);
            return;
        }
        doLogout();
    };

    const clockOutAndLogout = async () => {
        setBusy(true);
        try {
            await riderService.clockOut();
            setRiderState({ isActive: false, clockIn: null, riderStatus: 'offline' });
            setShowClockOut(false);
            await doLogout();
        } catch (err) {
            setError(err.message || 'Could not clock out');
            setBusy(false);
        }
    };

    const statusLabel = rider.riderStatus === 'on-delivery'
        ? 'On delivery'
        : rider.riderStatus === 'online' ? 'Online' : 'Offline';

    const dotClass = rider.riderStatus === 'on-delivery'
        ? 'busy' : rider.riderStatus === 'online' ? 'on' : 'off';

    return (
        <div className="rdr-shell">
            <header className="rdr-topbar">
                <div className="rdr-topbar-left">
                    <span className="rdr-hello">Rider</span>
                    <span className="rdr-name">{user?.name || 'Rider'}</span>
                    <span className="rdr-shift-pill">
                        <span className={`rdr-dot ${dotClass}`}></span>
                        {statusLabel}
                        {rider.isActive ? ' · on shift' : ''}
                    </span>
                </div>

                <div className="rdr-topbar-actions">
                    <button
                        className={`rdr-toggle ${isOnline ? 'online' : 'offline'}`}
                        onClick={toggleOnline}
                        disabled={busy || rider.riderStatus === 'on-delivery'}
                        title={rider.riderStatus === 'on-delivery'
                            ? 'Finish your delivery first'
                            : isOnline ? 'Go offline' : 'Go online'}
                    >
                        <span className={`rdr-dot ${isOnline ? 'on' : 'off'}`}></span>
                        {isOnline ? 'Online' : 'Offline'}
                    </button>

                    <NavLink to="/rider/notifications" className="rdr-bell" aria-label="Notifications">
                        <i className="bi bi-bell-fill"></i>
                        {unreadNotifCount > 0 && <span className="rdr-nav-dot" style={{ top: 6, right: 6, marginRight: 0 }}></span>}
                    </NavLink>

                    <button className="rdr-bell" onClick={handleLogout} aria-label="Log out" title="Log out">
                        <i className="bi bi-box-arrow-right"></i>
                    </button>
                </div>
            </header>

            {error && <div className="rdr-banner rdr-banner-danger"><i className="bi bi-exclamation-triangle-fill"></i>{error}</div>}

            {money.isOverdue && (
                <div className="rdr-banner rdr-banner-danger">
                    <i className="bi bi-clock-fill"></i>
                    Your COD deposit is overdue. Deposit Rs {money.codOwed} now to keep your account active.
                </div>
            )}

            {!money.isOverdue && money.capReached && (
                <div className="rdr-banner rdr-banner-warn">
                    <i className="bi bi-cash-stack"></i>
                    Please clear today&apos;s pending payment to receive more cash orders.
                </div>
            )}

            <main className="rdr-content">
                <Outlet />
            </main>

            <nav className="rdr-bottomnav">
                {NAV.map((item) => (
                    <NavLink
                        key={item.to}
                        to={item.to}
                        className={({ isActive }) => `rdr-navitem${isActive ? ' active' : ''}`}
                    >
                        <i className={`bi ${item.icon}`}></i>
                        {item.label}
                    </NavLink>
                ))}
            </nav>

            {showClockOut && (
                <div className="rdr-modal-overlay" onClick={() => !busy && setShowClockOut(false)}>
                    <div className="rdr-modal" onClick={(e) => e.stopPropagation()}>
                        <h3>End your shift?</h3>
                        <p className="rdr-muted">
                            You are still on shift. Clocking out totals up today&apos;s cash and starts
                            your 60-minute deposit deadline.
                        </p>
                        <div className="rdr-btn-row">
                            <button className="rdr-btn rdr-btn-outline" disabled={busy} onClick={() => setShowClockOut(false)}>
                                Stay on shift
                            </button>
                            <button className="rdr-btn rdr-btn-primary" disabled={busy} onClick={clockOutAndLogout}>
                                {busy ? 'Working…' : 'Clock out & log out'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
