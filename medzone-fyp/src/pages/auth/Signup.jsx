import { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import './Auth.css';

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
    });
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);

    const handleChange = (e) => {
        setFormData({
            ...formData,
            [e.target.name]: e.target.value,
        });
        setError(''); // Clear error on input change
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
            // Prepare data to send
            const userData = {
                name: formData.name,
                email: formData.email,
                password: formData.password,
                role: formData.role,
            };

            // Add pharmacist-specific fields if role is pharmacist
            if (formData.role === 'pharmacist') {
                userData.pharmacyName = formData.pharmacyName;
                userData.licenseNumber = formData.licenseNumber;
            }

            const response = await signup(userData);

            // Redirect based on role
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
        <div className="auth-container">
            <div className="auth-card">
                <div className="auth-header">
                    <h1>Create Account</h1>
                    <p>Join MeDZone today</p>
                </div>

                {error && <div className="error-message">{error}</div>}

                <form onSubmit={handleSubmit} className="auth-form">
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

                    <div className="form-group">
                        <label htmlFor="role">I am a *</label>
                        <select
                            id="role"
                            name="role"
                            value={formData.role}
                            onChange={handleChange}
                            required
                        >
                            <option value="user">User</option>
                            <option value="pharmacist">Pharmacist</option>
                        </select>
                    </div>

                    {formData.role === 'pharmacist' && (
                        <>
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
                                    placeholder="Enter license number"
                                    required
                                />
                            </div>
                        </>
                    )}

                    <button type="submit" className="auth-button" disabled={loading}>
                        {loading ? 'Creating Account...' : 'Sign Up'}
                    </button>
                </form>

                <div className="auth-footer">
                    <p>
                        Already have an account? <Link to="/login">Login</Link>
                    </p>
                    <p>
                        <Link to="/">Back to Home</Link>
                    </p>
                </div>
            </div>
        </div>
    );
}

export default Signup;
