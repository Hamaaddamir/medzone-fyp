import api from './api';

/**
 * Credit-limit override.
 *
 * Two delivery mechanisms, one contract. Both end with a requestId that the
 * sale quotes as evidence, and the sale endpoint verifies them identically —
 * it never learns which one ran.
 *
 *   E1, in-person:  openRequest() → validatePassword()
 *                   The manager walks to the till and types their password.
 *                   KEPT as the fallback for when no manager device is online.
 *
 *   E2, remote:     requestRemote() → the manager approves on their own device
 *                   → the till hears 'override_approved' over the socket.
 */
const creditOverrideService = {
  // The id is minted server-side so a client cannot choose it — a chosen id
  // could be reused across sales to replay one approval.
  openRequest: async () => {
    try {
      const response = await api.post('/credit-override/request');
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to open an override request' };
    }
  },

  // E1: manager password at the counter.
  validatePassword: async (payload) => {
    try {
      const response = await api.post('/credit-override/validate-password', payload);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to validate the override' };
    }
  },

  // ─── E2 ──────────────────────────────────────────────────────────────────
  /**
   * Raise a request on the manager's own device.
   *
   * MANAGER_OFFLINE comes back as a 200 with success:false rather than an
   * error status, because it is not a failure — it is the answer, and the
   * caller acts on it by offering the in-person flow.
   */
  requestRemote: async (payload) => {
    try {
      const response = await api.post('/credit-override/request-remote', payload);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to reach the manager' };
    }
  },

  approve: async (payload) => {
    try {
      const response = await api.post('/credit-override/approve', payload);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to approve the request' };
    }
  },

  deny: async (payload) => {
    try {
      const response = await api.post('/credit-override/deny', payload);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to deny the request' };
    }
  },

  getLogs: async (params = {}) => {
    try {
      const response = await api.get('/credit-override/logs', { params });
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to load the override history' };
    }
  },

  getMissedCount: async () => {
    try {
      const response = await api.get('/credit-override/missed-count');
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to load missed requests' };
    }
  },

  acknowledgeMissed: async () => {
    try {
      const response = await api.post('/credit-override/acknowledge-missed');
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to acknowledge missed requests' };
    }
  },
};

export default creditOverrideService;
