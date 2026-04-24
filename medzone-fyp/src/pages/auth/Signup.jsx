import { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import TermsModal from './TermsModal';
import './Auth.css';
import './Signup.css';

function Signup() {
    const navigate = useNavigate();
    const { signup } = useAuth();
    const [formData, setFormData] = useState({
        name: '',
        email: '',
        password: '',
        confirmPassword: '',
        role: 'user',
        pharmacyName: '',
        licenseNumber: '',
        cnic: '',
        address: '',
    });
    const [termsAccepted, setTermsAccepted] = useState(false);
    const [showTerms, setShowTerms] = useState(false);
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);

    const handleChange = (e) => {
        setFormData({
            ...formData,
            [e.target.name]: e.target.value,
        });
        setError('');
    };

    const validateForm = () => {
        if (!formData.name || !formData.email || !formData.password) {
            setError('Please fill in all required fields');
            return false;
        }

        if (formData.password.length < 6) {
            setError('Password must be at least 6 characters long');
            return false;
        }

        if (formData.password !== formData.confirmPassword) {
            setError('Passwords do not match');
            return false;
        }

        if (formData.role === 'pharmacist') {
            if (!formData.pharmacyName || !formData.licenseNumber) {
                setError('Pharmacy name and license number are required for pharmacists');
                return false;
            }
            if (!formData.cnic) {
                setError('CNIC number is required for pharmacist verification');
                return false;
            }
            if (!formData.address) {
                setError('Pharmacy address is required');
                return false;
            }
            if (!termsAccepted) {
                setError('You must accept the Terms & Conditions to register as a pharmacist');
                return false;
            }
        }

        return true;
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setError('');

        if (!validateForm()) {
            return;
        }

        setLoading(true);

        try {
            const userData = {
                name: formData.name,
                email: formData.email,
                password: formData.password,
                role: formData.role,
            };

            if (formData.role === 'pharmacist') {
                userData.pharmacyName = formData.pharmacyName;
                userData.licenseNumber = formData.licenseNumber;
                userData.cnic = formData.cnic;
                userData.address = formData.address;
            }

            const response = await signup(userData);

            if (response.user.role === 'pharmacist') {
                if (response.user.isApproved) {
                    navigate('/pharmacist/dashboard');
                } else {
                    navigate('/pharmacist/pending');
                }
            } else {
                navigate('/medzone');
            }
        } catch (err) {
            setError(err.message || 'Signup failed. Please try again.');
        } finally {
            setLoading(false);
        }
    };

    return (
        <>
            {showTerms && <TermsModal onClose={() => setShowTerms(false)} />}

            <div className="auth-container">
                <div className="auth-card signup-card">
                    <div className="auth-header">
                        <div className="auth-logo">MeDZone</div>
                        <h1>Create Account</h1>
                        <p>Join MeDZone today</p>
                    </div>

                    {error && <div className="error-message">{error}</div>}

                    <form onSubmit={handleSubmit} className="auth-form">
                        {/* Role selector tabs */}
                        <div className="role-tabs">
                            <button
                                type="button"
                                className={`role-tab${formData.role === 'user' ? ' active' : ''}`}
                                onClick={() => { setFormData({ ...formData, role: 'user' }); setTermsAccepted(false); }}
                            >
                                👤 User
                            </button>
                            <button
                                type="button"
                                className={`role-tab${formData.role === 'pharmacist' ? ' active' : ''}`}
                                onClick={() => setFormData({ ...formData, role: 'pharmacist' })}
                            >
                                🏥 Pharmacist
                            </button>
                        </div>

                        {/* Common fields */}
                        <div className="form-group">
                            <label htmlFor="name">Full Name *</label>
                            <input
                                type="text"
                                id="name"
                                name="name"
                                value={formData.name}
                                onChange={handleChange}
                                placeholder="Enter your full name"
                                required
                            />
                        </div>

                        <div className="form-group">
                            <label htmlFor="email">Email *</label>
                            <input
                                type="email"
                                id="email"
                                name="email"
                                value={formData.email}
                                onChange={handleChange}
                                placeholder="Enter your email"
                                required
                            />
                        </div>

                        <div className="form-row-2">
                            <div className="form-group">
                                <label htmlFor="password">Password *</label>
                                <input
                                    type="password"
                                    id="password"
                                    name="password"
                                    value={formData.password}
                                    onChange={handleChange}
                                    placeholder="At least 6 characters"
                                    required
                                />
                            </div>

                            <div className="form-group">
                                <label htmlFor="confirmPassword">Confirm Password *</label>
                                <input
                                    type="password"
                                    id="confirmPassword"
                                    name="confirmPassword"
                                    value={formData.confirmPassword}
                                    onChange={handleChange}
                                    placeholder="Re-enter your password"
                                    required
                                />
                            </div>
                        </div>

                        {/* Pharmacist-specific fields */}
                        {formData.role === 'pharmacist' && (
                            <div className="pharmacist-fields">
                                <div className="pharmacist-section-label">
                                    <span>🏥</span> Pharmacy Details
                                </div>

                                <div className="form-row-2">
                                    <div className="form-group">
                                        <label htmlFor="pharmacyName">Pharmacy Name *</label>
                                        <input
                                            type="text"
                                            id="pharmacyName"
                                            name="pharmacyName"
                                            value={formData.pharmacyName}
                                            onChange={handleChange}
                                            placeholder="Enter pharmacy name"
                                            required
                                        />
                                    </div>

                                    <div className="form-group">
                                        <label htmlFor="licenseNumber">License Number *</label>
                                        <input
                                            type="text"
                                            id="licenseNumber"
                                            name="licenseNumber"
                                            value={formData.licenseNumber}
                                            onChange={handleChange}
                                            placeholder="e.g. PB-12345"
                                            required
                                        />
                                    </div>
                                </div>

                                <div className="form-group">
                                    <label htmlFor="cnic">CNIC Number *</label>
                                    <input
                                        type="text"
                                        id="cnic"
                                        name="cnic"
                                        value={formData.cnic}
                                        onChange={handleChange}
                                        placeholder="e.g. 35202-1234567-1"
                                        required
                                    />
                                </div>

                                <div className="form-group">
                                    <label htmlFor="address">Pharmacy Address *</label>
                                    <textarea
                                        id="address"
                                        name="address"
                                        value={formData.address}
                                        onChange={handleChange}
                                        placeholder="Enter full pharmacy address"
                                        rows={3}
                                        required
                                        className="auth-textarea"
                                    />
                                </div>

                                {/* Terms & Conditions */}
                                <div className="terms-check-row">
                                    <input
                                        type="checkbox"
                                        id="terms"
                                        checked={termsAccepted}
                                        onChange={(e) => setTermsAccepted(e.target.checked)}
                                    />
                                    <label htmlFor="terms" className="terms-check-label">
                                        I agree to the{' '}
                                        <span
                                            className="terms-link"
                                            onClick={() => setShowTerms(true)}
                                        >
                                            Terms & Conditions
                                        </span>
                                    </label>
                                </div>
                            </div>
                        )}

                        <button type="submit" className="auth-button" disabled={loading}>
                            {loading ? 'Creating Account…' : 'Sign Up'}
                        </button>
                    </form>

                    <div className="auth-footer">
                        <p>
                            Already have an account? <Link to="/login">Login</Link>
                        </p>
                        <p>
                            <Link to="/medzone">← Browse as Guest</Link>
                        </p>
                    </div>
                </div>
            </div>
        </>
    );
}

export default Signup;
