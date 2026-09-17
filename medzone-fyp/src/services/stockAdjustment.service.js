import api from './api';

const stockAdjustmentService = {
  list: async (medicineId = '') => {
    try {
      const qs = medicineId ? `?medicineId=${encodeURIComponent(medicineId)}` : '';
      const response = await api.get(`/stock-adjustments${qs}`);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to fetch stock adjustments' };
    }
  },

  // A stock-down adjustment also draws the quantity off the medicine's lots
  // server-side, inside one transaction — a rejected call has changed nothing.
  create: async (payload) => {
    try {
      const response = await api.post('/stock-adjustments', payload);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to record the stock adjustment' };
    }
  },
};

export default stockAdjustmentService;
