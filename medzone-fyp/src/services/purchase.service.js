import api from './api';

const purchaseService = {
  // ─── Suppliers ────────────────────────────────────────────────────────────
  getSuppliers: async () => {
    try {
      const response = await api.get('/purchases/suppliers');
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to fetch suppliers' };
    }
  },

  createSupplier: async (payload) => {
    try {
      const response = await api.post('/purchases/suppliers', payload);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to add supplier' };
    }
  },

  updateSupplier: async (id, payload) => {
    try {
      const response = await api.put(`/purchases/suppliers/${id}`, payload);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to update supplier' };
    }
  },

  // ─── Purchase orders ──────────────────────────────────────────────────────
  getPurchaseOrders: async (supplierId = '') => {
    try {
      const qs = supplierId ? `?supplierId=${encodeURIComponent(supplierId)}` : '';
      const response = await api.get(`/purchases/purchase-orders${qs}`);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to fetch purchase orders' };
    }
  },

  getPurchaseOrder: async (id) => {
    try {
      const response = await api.get(`/purchases/purchase-orders/${id}`);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to fetch purchase order' };
    }
  },

  createPurchaseOrder: async (payload) => {
    try {
      const response = await api.post('/purchases/purchase-orders', payload);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to create purchase order' };
    }
  },

  // Goods Receipt Note. Server-side this is one transaction across the order
  // line, the new batch, medicine stock and the supplier balance — a rejected
  // call has changed nothing at all, so the caller can safely re-submit the
  // corrected form.
  receivePurchaseOrder: async (id, items) => {
    try {
      const response = await api.put(`/purchases/purchase-orders/${id}/receive`, { items });
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to record the goods receipt' };
    }
  },
};

export default purchaseService;
