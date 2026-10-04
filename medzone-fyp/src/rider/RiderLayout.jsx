import { useEffect, useState, useSyncExternalStore } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import riderService from '../services/rider.service';
import useRiderChatUnread from './useRiderChatUnread';
import BroadcastCards from './BroadcastCards';
import LocationFallback from './LocationFallback';
import useRiderLocation, { acquireRiderLocationOnce } from './useRiderLocation';
import {
    getRiderState,
    subscribe,
    setRiderState,
    refreshRiderState,
    clearOtpState,
} from './riderStore';
import './rider.css';

// Data-driven like PharmacistNav's `links` array, so the bar is one map() rather
// than six near-identical blocks.
const NAV = [
    { to: '/rider/home', icon: 'bi-geo-alt-fill', label: 'Home' },
    { to: '/rider/orders', icon: 'bi-box-seam', label: 'Orders' },
    { to: '/rider/payments', icon: 'bi-cash-coin', label: 'Payments' },
    { to: '/rider/chat', icon: 'bi-chat-dots', label: 'Chat' },
    { to: '/rider/profile', icon: 'bi-person-circle', label: 'Profile' },
    { to: '/rider/support', icon: 'bi-life-preserver', label: 'Support' },
];

export default function RiderLayout() {
    const { user, logout } = useAuth();
    const { unreadNotifCount } = useSocket();
    const navigate = useNavigate();
    const rider = useSyncExternalStore(subscribe, getRiderState);
    const chatUnread = useRiderChatUnread();
    const hasChatUnread = chatUnread.manager > 0 || chatUnread.customer > 0;

    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [showClockOut, setShowClockOut] = useState(false);

    useEffect(() => {
        if (!rider.loaded) refreshRiderState();
    }, [rider.loaded]);

    // The COD banner has to be visible from every tab, not just Payments — it is
    // the reason a rider stops receiving cash orders, and they need to know that
    // wherever they happen to be looking. Written into the shared store (not
    // local state) so RiderHome's offer popup can gate on the same cap value.
    useEffect(() => {
        let active = true;
        const load = async () => {
            try {
                const res = await riderService.getPayments();
                if (active && res?.data?.today) setRiderState(res.data.today);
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

    // Batch H2: the rider's real location (or a chosen zone if they deny it) while
    // online — drives their map, the order pool's sorting, and the position the
    // server's dispatch radius query reads.
    const { socket } = useSocket();
    useRiderLocation({
        online: isOnline,
        onDelivery: rider.riderStatus === 'on-delivery',
        socket,
    });

    const toggleOnline = async () => {
        setBusy(true);
        setError('');
        try {
            if (!isOnline) {
                // First thing, before the shift requests: the browser's location
                // dialog should appear the instant Go Online is tapped.
                acquireRiderLocationOnce();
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

    // Warn before a refresh or tab close leaves the shift running. The cashier
    // layout has always done this; without it the rider's clock-out prompt was
    // trivially skipped by just closing the tab, which is how shifts ended up
    // open for hours with the rider still listed as available to managers.
    useEffect(() => {
        if (!rider.isActive) return undefined;
        const onBeforeUnload = (e) => {
            const message = 'You are still on shift. Clock out before leaving, or your shift stays open.';
            e.preventDefault();
            e.returnValue = message;
            return message;
        };
        window.addEventListener('beforeunload', onBeforeUnload);
        return () => window.removeEventListener('beforeunload', onBeforeUnload);
    }, [rider.isActive]);

    const doLogout = async () => {
        try {
            await logout();
            navigate('/login');
        } catch (err) {
            // The server refuses to log out a rider whose shift is still open.
            // The prompt below is the normal path there, but this catches the
            // case where the client's own view of the shift was out of date.
            if (err?.code === 'SHIFT_OPEN') {
                setRiderState({ isActive: true });
                setShowClockOut(true);
                setError(err.message || 'Clock out before logging out.');
                return;
            }
            // handleLogout calls this without awaiting, so anything rethrown
            // here would surface as an unhandled rejection rather than as UI.
            setError('Could not log out. Please try again.');
        }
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
            clearOtpState();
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
            <BroadcastCards />
            <header className="rdr-topbar">
                <div className="rdr-topbar-left">
                    <span className="rdr-hello">Rider</span>
                    <span className="rdr-name">{user?.name || 'Rider'}</span>
                    <span className="rdr-status-row">
                        <span className="rdr-shift-pill">
                            <span className={`rdr-dot ${dotClass}`}></span>
                            {statusLabel}
                            {rider.isActive ? ' · on shift' : ''}
                        </span>
                        {rider.capReached && (
                            <span className="rdr-badge rdr-badge-cod" title="Cash orders are blocked until pending COD is deposited">
                                COD Blocked
                            </span>
                        )}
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

            {rider.isOverdue && (
                <div className="rdr-banner rdr-banner-danger">
                    <i className="bi bi-clock-fill"></i>
                    Your COD deposit is overdue. Deposit Rs {rider.codOwed} now to keep your account active.
                </div>
            )}

            {!rider.isOverdue && rider.capReached && (
                <div className="rdr-banner rdr-banner-warn">
                    <i className="bi bi-cash-stack"></i>
                    <span>
                        Daily COD Cap Reached: Rs {rider.codOwed} / Rs 5,000. Please deposit pending COD to
                        receive more cash orders.
                    </span>
                    <NavLink to="/rider/payments" className="rdr-banner-action">Go to Payments</NavLink>
                </div>
            )}

            <LocationFallback online={isOnline} />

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
                        {item.label === 'Chat' && hasChatUnread && <span className="rdr-nav-dot"></span>}
                    </NavLink>
                ))}
            </nav>

            {showClockOut && (
                <div className="rdr-modal-overlay" onClick={() => !busy && setShowClockOut(false)}>
                    <div className="rdr-modal" onClick={(e) => e.stopPropagation()}>
                        <h3>Clock out before you log out</h3>
                        <p className="rdr-muted">
                            You are still on shift. Clocking out totals up today&apos;s cash and starts
                            your 60-minute deposit deadline. Until you do, managers still see you as
                            available for deliveries.
                        </p>
                        {error && <p className="rdr-modal-error">⚠️ {error}</p>}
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
