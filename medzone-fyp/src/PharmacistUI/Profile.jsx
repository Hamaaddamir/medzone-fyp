import { useState, useEffect } from 'react';
import api from '../services/api';
import { useAuth } from '../context/AuthContext.jsx';
import "./pharmacist.css";

const Profile = () => {
    const { user, updateUser } = useAuth();
    const [formData, setFormData] = useState({
        name: '',
        pharmacyName: '',
        address: '',
        phone: '',
        licenseNumber: '',
        cnic: '',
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
            });
            setEmail(user.email || '');
        }
        setLoading(false);
    }, [user]);

    const handleChange = (e) => {
        setFormData({ ...formData, [e.target.name]: e.target.value });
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

                    <button type="submit" className="btn-primary" disabled={saving}>
                        {saving ? 'Saving...' : 'Save Changes'}
                    </button>
                </form>
            </div>
        </div>
    );
};

export default Profile;
