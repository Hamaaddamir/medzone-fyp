import api from './api';

/**
 * Rider review reads, for the admin rider modal.
 *
 * The pharmacy review UI calls `api.post('/reviews', …)` inline from
 * PharmacyDetail.jsx, so there was no review service to extend. Writing one here
 * keeps the admin page consistent with how every other admin surface talks to the
 * backend, and gives the rating stats a single home.
 *
 * Note the rider's own reviews come from `riderService.getMyReviews()` instead:
 * that endpoint is scoped to the caller and needs no id.
 */
const reviewService = {
    // All reviews for one rider. Admin, or the rider themselves.
    getRiderReviews: async (riderId, limit) => {
        try {
            const res = await api.get(`/reviews/rider/${riderId}`, {
                params: limit ? { limit } : undefined,
            });
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to load reviews' };
        }
    },

    // Average, total, star distribution and a daily trend.
    getRiderStats: async (riderId, trendDays) => {
        try {
            const res = await api.get(`/reviews/rider/${riderId}/stats`, {
                params: trendDays ? { trendDays } : undefined,
            });
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to load rating stats' };
        }
    },

    // Remove a review and recompute the rider's average. Admin only — this is the
    // release valve when a malicious rating has pulled a rider into the automated
    // warning chain.
    deleteRiderReview: async (id) => {
        try {
            const res = await api.delete(`/reviews/rider/${id}`);
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to delete the review' };
        }
    },
};

export default reviewService;
