import { useEffect } from 'react';
import { MapContainer, TileLayer, Marker, Popup, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';

// Fix broken default marker icon in React
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
    iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png',
    iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png',
    shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
});

// Green cross icon for pharmacies
const pharmacyIcon = new L.Icon({
    iconUrl: 'https://cdn-icons-png.flaticon.com/512/4320/4320337.png',
    iconSize: [32, 32],
    iconAnchor: [16, 32],
    popupAnchor: [0, -32]
});

// Auto-center map when user location changes
function MapCenter({ coords }) {
    const map = useMap();
    useEffect(() => {
        if (coords) map.setView(coords, 14);
    }, [coords, map]);
    return null;
}

export default function PharmacyMap({ pharmacies, userLocation }) {
    // Default: Karachi center
    const defaultCenter = [24.8607, 67.0011];

    return (
        <MapContainer
            center={defaultCenter}
            zoom={12}
            style={{ height: '400px', width: '100%', borderRadius: '12px' }}
        >
            <TileLayer
                attribution='&copy; OpenStreetMap contributors'
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />

            {/* Show user location if available */}
            {userLocation && (
                <>
                    <Marker position={userLocation}>
                        <Popup>You are here</Popup>
                    </Marker>
                    <MapCenter coords={userLocation} />
                </>
            )}

            {/* Show pharmacy pins */}
            {pharmacies?.map((pharmacy) => (
                pharmacy?.latitude && pharmacy?.longitude ? (
                    <Marker
                        key={pharmacy._id}
                        position={[pharmacy.latitude, pharmacy.longitude]}
                        icon={pharmacyIcon}
                    >
                        <Popup>
                            <strong>{pharmacy.name}</strong><br />
                            {pharmacy.address}
                        </Popup>
                    </Marker>
                ) : null
            ))}
        </MapContainer>
    );
}