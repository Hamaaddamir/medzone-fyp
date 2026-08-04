import { useState, useEffect } from 'react';
import profileService from '../services/profile.service';
import "./pharmacist.css";

const Profile = () => {
    const [profile, setProfile] = useState({
        name: '',
        email: '',
        phone: '',
        pharmacyName: '',
        licenseNumber: '',
        address: ''
    });
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [success, setSuccess] = useState('');

    useEffect(() => {
        const fetchProfile = async () => {
            try {
                const data = await profileService.getProfile();
                setProfile({
                    name: data.user.name || '',
                    email: data.user.email || '',
                    phone: data.user.phone || '',
                    pharmacyName: data.user.pharmacyName || '',
                    licenseNumber: data.user.licenseNumber || '',
                    address: data.user.address || ''
                });
            } catch (err) {
                setError('Failed to load profile');
                console.error(err);
            } finally {
                setLoading(false);
            }
        };

        fetchProfile();
    }, []);

    const handleChange = (e) => {
        setProfile({ ...profile, [e.target.name]: e.target.value });
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setError('');
        setSuccess('');
        try {
            await profileService.updateProfile(profile);
            setSuccess('Profile updated successfully!');
        } catch (err) {
            setError(err.message || 'Failed to update profile');
        }
    };

    if (loading) return <div className="pharmacist-container">Loading...</div>;

    return (
        <>

            <div className="pharmacist-container">
                <h2>Pharmacist Profile</h2>

                <div className="profile-grid">
                    <div className="pharmacist-card profile-card">
                        <h3>Personal Details</h3>
                        {error && <div className="error-message">{error}</div>}
                        {success && <div className="success-message">{success}</div>}

                        <form onSubmit={handleSubmit}>
                            <div className="form-group">
                                <label>Full Name</label>
                                <input
                                    type="text"
                                    name="name"
                                    value={profile.name}
                                    onChange={handleChange}
                                    required
                                />
                            </div>

                            <div className="form-group">
                                <label>Email</label>
                                <input
                                    type="email"
                                    name="email"
                                    value={profile.email}
                                    disabled
                                    className="input-disabled"
                                />
                            </div>

                            <div className="form-group">
                                <label>Phone Number</label>
                                <input
                                    type="tel"
                                    name="phone"
                                    value={profile.phone}
                                    onChange={handleChange}
                                />
                            </div>

                            <div className="form-group">
                                <label>Address</label>
                                <textarea
                                    name="address"
                                    value={profile.address}
                                    onChange={handleChange}
                                    rows="3"
                                />
                            </div>

                            <button type="submit" className="btn-primary">Save Changes</button>
                        </form>
                    </div>

                    <div className="pharmacist-card pharmacy-details-card">
                        <h3>Pharmacy Information</h3>
                        <div className="info-group">
                            <label>Pharmacy Name</label>
                            <p className="info-value">{profile.pharmacyName}</p>
                        </div>
                        <div className="info-group">
                            <label>License Number</label>
                            <p className="info-value">{profile.licenseNumber}</p>
                        </div>
                        <div className="info-group">
                            <p className="info-note">To update pharmacy details, please contact admin support.</p>
                        </div>
                    </div>
                </div>
            </div>
        </>
    );
};

export default Profile;
