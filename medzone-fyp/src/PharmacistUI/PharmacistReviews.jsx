import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import api from "../services/api";
import "./pharmacist.css";

const StarRating = ({ value = 0 }) => {
  return (
    <span className="review-stars" aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((num) => (
        <span
          key={num}
          className={`star-icon ${num <= Math.round(value) ? "filled" : "empty"}`}
        >
          ★
        </span>
      ))}
    </span>
  );
};

function PharmacistReviews() {
  const navigate = useNavigate();
  const [reviews, setReviews] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const fetchReviews = async () => {
      try {
        setLoading(true);
        setError("");
        const res = await api.get("/reviews/my");
        const data = res.data?.data || [];
        setReviews(data);
      } catch (err) {
        setError(err.response?.data?.message || "Failed to load reviews.");
      } finally {
        setLoading(false);
      }
    };
    fetchReviews();
  }, []);

  const averageRating =
    reviews.length > 0
      ? Math.round((reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length) * 10) / 10
      : 0;

  return (
    <div className="pharmacist-container pharmacist-reviews-page">
      <button className="reviews-back-btn" onClick={() => navigate("/pharmacist/dashboard")}>
        ← Back to Dashboard
      </button>

      <div className="reviews-page-header">
        <div>
          <h2>⭐ Customer Reviews</h2>
          <p>All reviews and ratings from your customers</p>
        </div>
        {!loading && !error && reviews.length > 0 && (
          <div className="reviews-page-summary">
            <span className="reviews-page-avg">{averageRating}</span>
            <StarRating value={averageRating} />
            <span className="reviews-page-count">
              {reviews.length} review{reviews.length === 1 ? "" : "s"}
            </span>
          </div>
        )}
      </div>

      {loading && (
        <div className="reviews-loading">Loading reviews…</div>
      )}

      {!loading && error && (
        <div className="reviews-error">{error}</div>
      )}

      {!loading && !error && reviews.length === 0 && (
        <div className="dashboard-reviews-empty">
          <div className="empty-icon">📝</div>
          <p>No customer reviews yet. Reviews will appear here once customers rate your pharmacy.</p>
        </div>
      )}

      {!loading && !error && reviews.length > 0 && (
        <div className="reviews-page-list">
          {reviews.map((review) => (
            <div className="dashboard-review-card" key={review._id}>
              <div className="dashboard-review-header">
                <div className="dashboard-reviewer">
                  <div className="dashboard-reviewer-avatar">
                    {(review.customerId?.name || "U").charAt(0).toUpperCase()}
                  </div>
                  <div className="dashboard-reviewer-name">
                    {review.customerId?.name || "Anonymous"}
                  </div>
                </div>
                <div className="dashboard-review-right">
                  <StarRating value={review.rating} />
                  <span className="dashboard-review-date">
                    {new Date(review.createdAt || Date.now()).toLocaleDateString("en-US", {
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                    })}
                  </span>
                </div>
              </div>
              <p className="dashboard-review-comment">{review.comment}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default PharmacistReviews;