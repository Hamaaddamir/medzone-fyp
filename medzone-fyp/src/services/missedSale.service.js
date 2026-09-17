import api from './api';

const missedSaleService = {
  // Logged by the cashier at the till, or by the manager. The branch is always
  // derived server-side from the signed-in user.
  create: async (payload) => {
    try {
      const response = await api.post('/missed-sales', payload);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to log the missed sale' };
    }
  },

  // Manager only: the full report plus the weekly "top missed" rollup.
  list: async () => {
    try {
      const response = await api.get('/missed-sales');
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to fetch missed sales' };
    }
  },
};

export default missedSaleService;
