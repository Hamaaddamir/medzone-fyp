import api from './api';

// Same shape as the other service modules: one method per endpoint, errors
// re-thrown as the server's own payload so callers can read `.message`.
const riderService = {
    // ── Profile ──
    getMe: async () => {
        try {
            const res = await api.get('/rider/me');
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to load your profile' };
        }
    },

    // ── Shift ──
    clockIn: async () => {
        try {
            const res = await api.post('/rider/clock-in');
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to clock in' };
        }
    },

    clockOut: async () => {
        try {
            const res = await api.post('/rider/clock-out');
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to clock out' };
        }
    },

    getShifts: async (activeOnly = false) => {
        try {
            const res = await api.get(`/rider/my-shifts${activeOnly ? '?active=true' : ''}`);
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to load shifts' };
        }
    },

    setStatus: async (riderStatus) => {
        try {
            const res = await api.patch('/rider/status', { riderStatus });
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to update status' };
        }
    },

    // ── Deliveries ──
    getDeliveries: async (params = {}) => {
        try {
            const res = await api.get('/rider/my-deliveries', { params });
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to load deliveries' };
        }
    },

    getDelivery: async (id) => {
        try {
            const res = await api.get(`/rider/orders/${id}`);
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to load delivery' };
        }
    },

    // The cached road route for this delivery, resolved and fetched at most once
    // per order (backend/utils/routeStore.js) — the rider app walks an index
    // along `points` rather than requesting a fresh route on every tick.
    getRoute: async (id) => {
        try {
            const res = await api.get(`/rider/orders/${id}/route`);
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to load the route' };
        }
    },

    // ── Order actions. One helper per stage, so the page reads as the workflow. ──
    accept: async (id) => {
        try {
            const res = await api.post(`/rider/orders/${id}/accept`);
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to accept' };
        }
    },

    // Batch H1: claim a broadcast order. Rejects with the server body, so the
    // caller can tell `{ taken: true }` ("Already taken") from `{ expired: true }`.
    acceptBroadcast: async (id) => {
        try {
            const res = await api.post(`/orders/${id}/rider-accept`);
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to accept' };
        }
    },

    decline: async (id) => {
        try {
            const res = await api.post(`/rider/orders/${id}/decline`);
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to decline' };
        }
    },

    arrivedPharmacy: async (id) => {
        try {
            const res = await api.post(`/rider/orders/${id}/arrived-pharmacy`);
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to report arrival' };
        }
    },

    pickedUp: async (id) => {
        try {
            const res = await api.post(`/rider/orders/${id}/picked-up`);
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to confirm pickup' };
        }
    },

    arrivedCustomer: async (id, coords) => {
        try {
            const res = await api.post(`/rider/orders/${id}/arrived-customer`, coords || {});
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to report arrival' };
        }
    },

    verifyDeliveryOtp: async (id, otp) => {
        try {
            const res = await api.post(`/rider/orders/${id}/verify-delivery-otp`, { otp });
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to verify the code' };
        }
    },

    markDelivered: async (id) => {
        try {
            const res = await api.post(`/rider/orders/${id}/delivered`);
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to complete the delivery' };
        }
    },

    startReturn: async (id, reason) => {
        try {
            const res = await api.post(`/rider/orders/${id}/return`, { reason });
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to start the return' };
        }
    },

    verifyReturnOtp: async (id, otp) => {
        try {
            const res = await api.post(`/rider/orders/${id}/verify-return-otp`, { otp });
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to verify the code' };
        }
    },

    // ── Money ──
    getPayments: async () => {
        try {
            const res = await api.get('/rider/payments');
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to load payments' };
        }
    },

    createDeposit: async (payload) => {
        try {
            const res = await api.post('/rider/deposits', payload);
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to record the deposit' };
        }
    },

    updatePayoutAccount: async (payload) => {
        try {
            const res = await api.put('/rider/payout-account', payload);
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to update payout account' };
        }
    },

    // ── Customer contact consent ──
    // Asks the customer to share their phone number for one delivery. The rider
    // only ever sees a masked number until they answer.
    requestContact: async (id) => {
        try {
            const res = await api.post(`/rider/orders/${id}/request-contact`);
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to ask the customer' };
        }
    },

    // ── Reviews ──
    getMyReviews: async () => {
        try {
            const res = await api.get('/rider/my-reviews');
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to load your reviews' };
        }
    },

    // ── Support ──
    reportIssue: async (payload) => {
        try {
            const res = await api.post('/rider/support/report', payload);
            return res.data;
        } catch (error) {
            throw error.response?.data || { message: 'Failed to send the report' };
        }
    },
};

export default riderService;
