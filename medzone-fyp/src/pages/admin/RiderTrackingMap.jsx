import { Fragment, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { MapContainer, TileLayer, Marker, Popup } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import trackingService from '../../services/tracking.service';
import { useSocket } from '../../context/SocketContext';
import { DEFAULT_CENTRE } from '../../utils/zoneCentres';
import './AdminPages.css';
import './RiderTrackingMap.css';

const pin = (emoji, color) => L.divIcon({
    className: 'rtm-pin',
    html: `<span class="rtm-pin-dot" style="background:${color}">${emoji}</span>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
});
const PHARMACY_ICON = pin('🏪', '#10b981');
const CUSTOMER_ICON = pin('🏠', '#2563eb');
const RIDER_ICON = pin('🛵', '#f59e0b');

function RiderTrackingMap() {
    const [fleet, setFleet] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [zoneFilter, setZoneFilter] = useState('all');
    const [riderFilter, setRiderFilter] = useState('all');
    const { riderPosition } = useSocket();

    const load = async () => {
        try {
            const res = await trackingService.getFleet();
            setFleet(res.data || []);
            setError('');
        } catch (err) {
            setError(err.message || 'Failed to load fleet data');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => { load(); }, []);

    // Live via the socket's admin_fleet room rather than a 10-second poll — every
    // rider move already reaches this page the instant it happens.
    useEffect(() => {
        if (!riderPosition) return;
        setFleet((prev) => prev.map((entry) => (
            String(entry.orderId) === String(riderPosition.orderId)
                ? {
                    ...entry,
                    progress: {
                        ...entry.progress,
                        position: riderPosition.position,
                        progress: riderPosition.progress,
                        metresRemaining: riderPosition.metresRemaining,
                        etaSeconds: riderPosition.etaSeconds,
                    },
                }
                : entry
        )));
    }, [riderPosition]);

    const zones = useMemo(
        () => [...new Set(fleet.map((f) => f.rider?.zone).filter(Boolean))].sort(),
        [fleet]
    );
    const riders = useMemo(
        () => [...new Map(fleet.map((f) => [f.rider?._id, f.rider])).values()].filter(Boolean),
        [fleet]
    );

    const filtered = fleet.filter((f) => {
        if (zoneFilter !== 'all' && f.rider?.zone !== zoneFilter) return false;
        if (riderFilter !== 'all' && String(f.rider?._id) !== riderFilter) return false;
        return true;
    });

    const center = filtered[0]?.pharmacy?.point || DEFAULT_CENTRE;

    return (
        <div className="admin-page">
            <div className="page-header">
                <h1>Rider Tracking</h1>
                <p>Every active delivery, live</p>
            </div>

            {error && <div className="error-message">{error}</div>}

            <div className="filter-bar">
                <div className="filter-group">
                    <label>Zone:</label>
                    <select value={zoneFilter} onChange={(e) => setZoneFilter(e.target.value)}>
                        <option value="all">All Zones</option>
                        {zones.map((z) => <option key={z} value={z}>{z}</option>)}
                    </select>
                </div>
                <div className="filter-group">
                    <label>Rider:</label>
                    <select value={riderFilter} onChange={(e) => setRiderFilter(e.target.value)}>
                        <option value="all">All Riders</option>
                        {riders.map((r) => <option key={r._id} value={r._id}>{r.name}</option>)}
                    </select>
                </div>
            </div>

            {loading ? (
                <div className="admin-loading">Loading…</div>
            ) : filtered.length === 0 ? (
                <div className="empty-state">
                    <div className="empty-icon">🗺️</div>
                    <p>No active deliveries match this filter.</p>
                </div>
            ) : (
                <div className="rtm-map-wrap">
                    <MapContainer center={center} zoom={12} className="rtm-map">
                        <TileLayer
                            attribution="&copy; OpenStreetMap contributors"
                            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                        />
                        {filtered.map((entry) => (
                            <Fragment key={entry.orderId}>
                                {entry.pharmacy?.point && (
                                    <Marker position={entry.pharmacy.point} icon={PHARMACY_ICON}>
                                        <Popup>{entry.pharmacy.name || 'Pharmacy'}</Popup>
                                    </Marker>
                                )}
                                {entry.customerPoint && (
                                    <Marker position={entry.customerPoint} icon={CUSTOMER_ICON}>
                                        <Popup>Delivery address</Popup>
                                    </Marker>
                                )}
                                {(entry.progress?.position || entry.customerPoint) && (
                                    <Marker
                                        position={entry.progress?.position || entry.pharmacy?.point}
                                        icon={RIDER_ICON}
                                    >
                                        <Popup>
                                            <div className="rtm-popup">
                                                <div className="rtm-popup-title">Order #{entry.orderIdDisplay}</div>
                                                <div>Rider: {entry.rider?.name}</div>
                                                <div>{entry.pharmacy?.name} → Customer</div>
                                                {entry.progress?.etaSeconds != null && (
                                                    <div>ETA: {Math.round(entry.progress.etaSeconds / 60)} min</div>
                                                )}
                                                <Link to="/admin/riders" className="rtm-popup-link">
                                                    View Rider →
                                                </Link>
                                            </div>
                                        </Popup>
                                    </Marker>
                                )}
                            </Fragment>
                        ))}
                    </MapContainer>
                </div>
            )}
        </div>
    );
}

export default RiderTrackingMap;
