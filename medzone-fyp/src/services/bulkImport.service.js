import api from './api';

const bulkImportService = {
  // multipart — file plus, optionally, a JSON-stringified columnMap when the
  // pharmacist has corrected the auto-detected mapping and is re-running it.
  upload: async (file, columnMap) => {
    try {
      const formData = new FormData();
      formData.append('file', file);
      if (columnMap) formData.append('columnMap', JSON.stringify(columnMap));
      const response = await api.post('/import/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to upload the file' };
    }
  },

  getSession: async (sessionId) => {
    try {
      const response = await api.get(`/import/${sessionId}`);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to load the import session' };
    }
  },

  updateRows: async (sessionId, updates) => {
    try {
      const response = await api.patch(`/import/${sessionId}/rows`, updates);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to save review decisions' };
    }
  },

  cancel: async (sessionId) => {
    try {
      const response = await api.delete(`/import/${sessionId}`);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to cancel the import' };
    }
  },

  // Batch G2
  commit: async (sessionId) => {
    try {
      const response = await api.post(`/import/${sessionId}/commit`);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to import — nothing was changed' };
    }
  },

  undo: async (sessionId) => {
    try {
      const response = await api.delete(`/import/${sessionId}/committed`);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to undo the import' };
    }
  },

  dismissNudge: async () => {
    try {
      const response = await api.patch('/import/nudge-dismiss');
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to save your preference' };
    }
  },
};

export default bulkImportService;
