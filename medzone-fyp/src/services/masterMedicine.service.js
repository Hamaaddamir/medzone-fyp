import api from './api';

const masterMedicineService = {
  // Paginated catalogue search — never fetches everything at once (18,706 rows).
  search: async ({ q = '', category = '', dosageForm = '', page = 1, limit = 25 } = {}) => {
    try {
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (category) params.set('category', category);
      if (dosageForm) params.set('dosageForm', dosageForm);
      params.set('page', String(page));
      params.set('limit', String(limit));
      const response = await api.get(`/master-medicines?${params.toString()}`);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to search the catalogue' };
    }
  },

  getById: async (id) => {
    try {
      const response = await api.get(`/master-medicines/${id}`);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to fetch catalogue record' };
    }
  },
};

export default masterMedicineService;
