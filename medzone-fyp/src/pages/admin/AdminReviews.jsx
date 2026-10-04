import { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import api from '../../services/api';
import { confirmAction } from '../../utils/confirmStore';
import './AdminPages.css';

function AdminReviews() {
    const { user } = useAuth();
    const navigate = useNavigate();
    const [reviews, setReviews] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [successMsg, setSuccessMsg] = useState('');

    useEffect(() => {
        if (!user || user.role !== 'admin') {
            navigate('/login');
            return;
        }
        fetchReviews();
    }, [user, navigate]);

    const fetchReviews = async () => {
        setLoading(true);
        setError('');
        try {
            const response = await api.get('/reviews');
            setReviews(response.data?.data || []);
        } catch (err) {
            setError(err.response?.data?.message || err.message || 'Failed to load reviews');
        } finally {
            setLoading(false);
        }
    };

    const handleDelete = async (id) => {
        const confirmed = await confirmAction({
            title: 'Delete this review?',
            message: 'Are you sure you want to delete this review?',
            confirmText: 'Delete',
            cancelText: 'Cancel',
            danger: true,
        });
        if (!confirmed) {
            return;
        }
        try {
            await api.delete(`/reviews/${id}`);
            setSuccessMsg('Review deleted successfully');
            setTimeout(() => setSuccessMsg(''), 3000);
            fetchReviews();
        } catch (err) {
            setError(err.response?.data?.message || 'Failed to delete review');
        }
    };

    const truncateComment = (comment, maxLength = 80) => {
        if (!comment) return '';
        return comment.length > maxLength ? comment.slice(0, maxLength) + '...' : comment;
    };

    const formatDate = (dateString) => {
        if (!dateString) return '-';
        return new Date(dateString).toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric'
        });
    };

    const renderStars = (rating) => {
        const count = Math.min(Math.max(rating || 0, 0), 5);
        return (
            <span className="star-icons">
                {Array.from({ length: 5 }, (_, i) => (
                    <i
                        key={i}
                        className={`bi ${i < count ? 'bi-star-fill' : 'bi-star'} ${i < count ? 'filled' : 'empty'}`}
                    ></i>
                ))}
            </span>
        );
    };

    if (loading) {
        return (
            <div className="admin-page">
                <div className="page-header">
                    <h1>Review Management</h1>
                    <p>View and manage customer reviews</p>
                </div>
                <div className="admin-loading">
                    <span className="loading-spinner"></span>
                    Loading reviews...
                </div>
            </div>
        );
    }

    return (
        <div className="admin-page">
            <div className="page-header">
                <h1>Review Management</h1>
                <p>View and manage customer reviews</p>
            </div>

            {error && <div className="error-message">{error}</div>}
            {successMsg && <div className="success-message">{successMsg}</div>}

            <div className="admin-content">
                <div className="stats-row">
                    <div className="stat-card info with-icon">
                        <div className="stat-icon-circle icon-purple"><i className="bi bi-chat-square-text"></i></div>
                        <div className="stat-info">
                            <h3>Total Reviews</h3>
                            <p className="stat-number">{reviews.length}</p>
                        </div>
                    </div>
                    <div className="stat-card warning with-icon">
                        <div className="stat-icon-circle icon-amber"><i className="bi bi-star"></i></div>
                        <div className="stat-info">
                            <h3>Average Rating</h3>
                            <p className="stat-number">
                                {reviews.length > 0
                                    ? `${(reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length).toFixed(1)} ⭐`
                                    : '—'}
                            </p>
                        </div>
                    </div>
                    <div className="stat-card success with-icon">
                        <div className="stat-icon-circle icon-green"><i className="bi bi-star-fill"></i></div>
                        <div className="stat-info">
                            <h3>5-Star Reviews</h3>
                            <p className="stat-number">{reviews.filter(r => r.rating === 5).length}</p>
                        </div>
                    </div>
                </div>

                <div className="review-list">
                    <h2>All Reviews ({reviews.length})</h2>
                    {reviews.length === 0 ? (
                        <div className="empty-state">
                            <div className="empty-icon">💬</div>
                            <h3>No Reviews Found</h3>
                            <p>Customer reviews will appear here once they start reviewing pharmacies.</p>
                        </div>
                    ) : (
                        <div className="table-container">
                            <table className="user-table">
                                <thead>
                                    <tr>
                                        <th><i className="bi bi-person"></i> Customer</th>
                                        <th><i className="bi bi-building"></i> Pharmacy</th>
                                        <th><i className="bi bi-star"></i> Rating</th>
                                        <th><i className="bi bi-chat"></i> Comment</th>
                                        <th><i className="bi bi-calendar"></i> Date</th>
                                        <th><i className="bi bi-trash"></i> Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {reviews.map((review) => (
                                        <tr key={review._id}>
                                            <td>{review.customerId?.name || 'Anonymous'}</td>
                                            <td>{review.pharmacyId?.pharmacyName || 'Unknown Pharmacy'}</td>
                                            <td>
                                                <span className="rating-stars">
                                                    {/* renderStars already returns the .star-icons wrapper. */}
                                                    {renderStars(review.rating)}
                                                    <span className="rating-number">{review.rating}/5</span>
                                                </span>
                                            </td>
                                            <td className="comment-cell" title={review.comment}>
                                                {truncateComment(review.comment)}
                                            </td>
                                            <td>{formatDate(review.createdAt)}</td>
                                            <td>
                                                <button
                                                    className="btn-delete-review"
                                                    onClick={() => handleDelete(review._id)}
                                                >
                                                    <i className="bi bi-trash"></i> Delete
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

export default AdminReviews;