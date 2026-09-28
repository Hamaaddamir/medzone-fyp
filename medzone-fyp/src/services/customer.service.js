import api from './api';

const customerService = {
  // ── Cashier-accessible (till) ──────────────────────────────────────────────
  search: async (q = '') => {
    try {
      const response = await api.get(`/customers/search?q=${encodeURIComponent(q)}`);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to search customers' };
    }
  },

  // Registers with creditLimit 0 — a cashier can record WHO someone is, but
  // only a manager decides how much they may owe.
  quickCreate: async (payload) => {
    try {
      const response = await api.post('/customers/quick-create', payload);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to register customer' };
    }
  },

  // ── Manager ───────────────────────────────────────────────────────────────
  list: async ({ owing } = {}) => {
    try {
      const response = await api.get(`/customers${owing ? '?owing=true' : ''}`);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to fetch customers' };
    }
  },

  create: async (payload) => {
    try {
      const response = await api.post('/customers', payload);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to add customer' };
    }
  },

  update: async (id, payload) => {
    try {
      const response = await api.put(`/customers/${id}`, payload);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to update customer' };
    }
  },

  // Soft delete — the record and its ledger history always survive.
  disable: async (id) => {
    try {
      const response = await api.delete(`/customers/${id}`);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to disable customer' };
    }
  },

  // The running balance on each row is computed server-side. Never recompute
  // it here: it is the number a customer argues about, and two clients
  // deriving it separately is how two different answers appear.
  ledger: async (id) => {
    try {
      const response = await api.get(`/customers/${id}/ledger`);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to load the ledger' };
    }
  },

  // CEO only — outstanding credit per branch.
  creditExposure: async () => {
    try {
      const response = await api.get('/customers/credit-exposure');
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to load credit exposure' };
    }
  },

  recordPayment: async (payload) => {
    try {
      const response = await api.post('/credit-payments', payload);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to record the payment' };
    }
  },
};

export default customerService;
