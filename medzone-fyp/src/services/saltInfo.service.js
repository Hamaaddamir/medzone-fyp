import api from './api';

/**
 * Patient-facing medicine information from the MedZone salt dictionary.
 * See backend/routes/saltInfo.js.
 */
const saltInfoService = {
  // Customer detail page. `data` is null when the medicine has no verified
  // match — that is an answer, not an error.
  getForMedicine: async (medicineId) => {
    try {
      const response = await api.get(`/salt-info/${medicineId}`);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to load medicine information' };
    }
  },

  // Manager's Edit Medicine form, looked up by name while they are still
  // typing — the medicine may not have been saved yet.
  lookup: async (genericName, medicineName = '') => {
    try {
      const response = await api.get('/salt-info/lookup', { params: { genericName, medicineName } });
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to look up salt information' };
    }
  },

  // Suggestions for the Generic Name field.
  getNames: async () => {
    try {
      const response = await api.get('/salt-info/names');
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to load salt names' };
    }
  },
};

export default saltInfoService;
