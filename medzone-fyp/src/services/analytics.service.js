import api from './api';

const buildQuery = ({ startDate, endDate, branchId } = {}) => {
  const params = new URLSearchParams();
  if (startDate) params.set('startDate', startDate);
  if (endDate) params.set('endDate', endDate);
  if (branchId) params.set('branchId', branchId);
  const qs = params.toString();
  return qs ? `?${qs}` : '';
};

const analyticsService = {
  // Gross profit built from cost snapshots frozen at sale time. Revenue is
  // always net of any POS discount; sales with no recorded purchase cost come
  // back separately as unknownCostRevenue rather than inflating the margin.
  getProfit: async (range) => {
    try {
      const response = await api.get(`/analytics/profit${buildQuery(range)}`);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to load profit analytics' };
    }
  },

  // CEO only.
  getProfitByBranch: async (range) => {
    try {
      const response = await api.get(`/analytics/profit-by-branch${buildQuery(range)}`);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to load branch profit comparison' };
    }
  },
};

export default analyticsService;
