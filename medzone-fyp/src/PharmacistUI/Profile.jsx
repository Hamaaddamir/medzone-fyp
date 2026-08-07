import { useState, useEffect } from 'react';
import { MapContainer, TileLayer, Marker, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import api from '../services/api';
import { useAuth } from '../context/AuthContext.jsx';
import "./pharmacist.css";

// Fix broken default marker icon in React
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
    iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png',
    iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png',
    shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
});

// Map click handler — picks lat/lng and reverse geocodes to address
function MapClickHandler({ onPick }) {
    useMapEvents({
        click: (e) => {
            onPick(e.latlng.lat, e.latlng.lng);
        },
    });
    return null;
}

const Profile = () => {
    const { user, updateUser } = useAuth();
    const [formData, setFormData] = useState({
        name: '',
        pharmacyName: '',
        address: '',
        phone: '',
        licenseNumber: '',
        cnic: '',
        openingTime: '',
        closingTime: '',
        latitude: '',
        longitude: '',
    });
    const [email, setEmail] = useState('');
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [success, setSuccess] = useState('');
    const [locationMapped, setLocationMapped] = useState(false);

    useEffect(() => {
        if (user) {
            setFormData({
                name: user.name || '',
                pharmacyName: user.pharmacyName || '',
                address: user.address || '',
                phone: user.phone || '',
                licenseNumber: user.licenseNumber || '',
                cnic: user.cnic || '',
                openingTime: user.openingTime || '9:00 AM',
                closingTime: user.closingTime || '11:00 PM',
                latitude: user.latitude || '',
                longitude: user.longitude || '',
            });
            setEmail(user.email || '');
        }
        setLoading(false);
    }, [user]);

    const handleChange = (e) => {
        setFormData({ ...formData, [e.target.name]: e.target.value });
    };

    // Handle map click — set lat/lng and reverse geocode to address
    const handleMapPick = async (lat, lng) => {
        setFormData(prev => ({ ...prev, latitude: lat, longitude: lng }));
        try {
            const res = await fetch(
                `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=json`,
                { headers: { 'User-Agent': 'MedZone/1.0' } }
            );
            const data = await res.json();
            if (data?.display_name) {
                setFormData(prev => ({ ...prev, address: data.display_name }));
            }
        } catch (e) {
            console.error('Reverse geocode failed:', e);
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setError('');
        setSuccess('');
        setLocationMapped(false);
        setSaving(true);

        try {
            const response = await api.put('/auth/updatedetails', formData);
            updateUser(response.data.data);
            setSuccess('Profile updated successfully!');
            if (response.data?.data?.latitude && response.data?.data?.longitude) {
                setLocationMapped(true);
            }
            window.location.reload();
        } catch (err) {
            setError(err.response?.data?.message || err.message || 'Failed to update profile');
        } finally {
            setSaving(false);
        }
    };

    if (loading) return <div className="pharmacist-container">Loading...</div>;

    return (
        <div className="pharmacist-container">
            <h2>Pharmacist Profile</h2>

            <div className="pharmacist-card profile-card" style={{ maxWidth: '640px' }}>
                <h3>Edit Profile</h3>
                {error && <div className="error-message">{error}</div>}
                {success && <div className="success-message">{success}</div>}
                {locationMapped && (
                    <p style={{ color: '#059669', fontSize: '0.9rem', marginBottom: '12px' }}>
                        Location mapped successfully
                    </p>
                )}

                <form onSubmit={handleSubmit}>
                    <div className="form-group">
                        <label>Full Name</label>
                        <input
                            type="text"
                            name="name"
                            value={formData.name}
                            onChange={handleChange}
                            required
                        />
                    </div>

                    <div className="form-group">
                        <label>Email</label>
                        <input
                            type="email"
                            value={email}
                            disabled
                            className="input-disabled"
                        />
                    </div>

                    <div className="form-group">
                        <label>Pharmacy Name</label>
                        <input
                            type="text"
                            name="pharmacyName"
                            value={formData.pharmacyName}
                            onChange={handleChange}
                            required
                        />
                    </div>

                    <div className="form-group">
                        <label>Pharmacy Location</label>
                        <div style={{ height: '280px', width: '100%', borderRadius: '8px', overflow: 'hidden', marginBottom: '8px' }}>
                            <MapContainer
                                center={[
                                    formData.latitude ? parseFloat(formData.latitude) : 24.8607,
                                    formData.longitude ? parseFloat(formData.longitude) : 67.0011,
                                ]}
                                zoom={13}
                                style={{ height: '100%', width: '100%' }}
                            >
                                <TileLayer
                                    attribution='&copy; OpenStreetMap contributors'
                                    url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                                />
                                {formData.latitude && formData.longitude && (
                                    <Marker position={[parseFloat(formData.latitude), parseFloat(formData.longitude)]} />
                                )}
                                <MapClickHandler onPick={handleMapPick} />
                            </MapContainer>
                        </div>
                        <p style={{ fontSize: '0.85rem', color: '#6b7280', marginBottom: '8px' }}>
                            Click anywhere on the map to set your pharmacy location. The address will auto-fill.
                        </p>
                    </div>

                    <div className="form-group">
                        <label>Address</label>
                        <textarea
                            name="address"
                            value={formData.address}
                            onChange={handleChange}
                            rows="3"
                            required
                        />
                    </div>

                    <div className="form-group">
                        <label>Phone Number</label>
                        <input
                            type="tel"
                            name="phone"
                            value={formData.phone}
                            onChange={handleChange}
                        />
                    </div>

                    <div className="form-group">
                        <label>License Number</label>
                        <input
                            type="text"
                            name="licenseNumber"
                            value={formData.licenseNumber}
                            onChange={handleChange}
                            required
                        />
                    </div>

                    <div className="form-group">
                        <label>CNIC</label>
                        <input
                            type="text"
                            name="cnic"
                            value={formData.cnic}
                            onChange={handleChange}
                            required
                        />
                    </div>

                    <div className="form-group">
                        <label>Opening Time</label>
                        <input
                            type="text"
                            name="openingTime"
                            value={formData.openingTime}
                            onChange={handleChange}
                            placeholder="e.g. 9:00 AM"
                        />
                    </div>

                    <div className="form-group">
                        <label>Closing Time</label>
                        <input
                            type="text"
                            name="closingTime"
                            value={formData.closingTime}
                            onChange={handleChange}
                            placeholder="e.g. 11:00 PM"
                        />
                    </div>

                    <button type="submit" className="btn-primary" disabled={saving}>
                        {saving ? 'Saving...' : 'Save Changes'}
                    </button>
                </form>
            </div>
        </div>
    );
};

export default Profile;
