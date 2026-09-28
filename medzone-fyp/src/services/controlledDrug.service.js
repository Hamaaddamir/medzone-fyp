import api from './api';

const buildQuery = ({ startDate, endDate, medicineId, cnic } = {}) => {
  const params = new URLSearchParams();
  if (startDate) params.set('startDate', startDate);
  if (endDate) params.set('endDate', endDate);
  if (medicineId) params.set('medicineId', medicineId);
  if (cnic) params.set('cnic', cnic);
  const qs = params.toString();
  return qs ? `?${qs}` : '';
};

const controlledDrugService = {
  // Manager only. The register is read-only by design — nothing in the app
  // edits or deletes a row, because a register that can be rewritten after the
  // fact is not a register.
  list: async (filters) => {
    try {
      const response = await api.get(`/controlled-drugs${buildQuery(filters)}`);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to load the controlled drug register' };
    }
  },
};

export default controlledDrugService;
