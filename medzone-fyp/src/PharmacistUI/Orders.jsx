import { useState, useEffect } from 'react';
import orderService from '../services/order.service';
import { useSocket } from '../context/SocketContext';

function Orders() {
  const [orders, setOrders] = useState([]);
  const [filteredOrders, setFilteredOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [paymentFilter, setPaymentFilter] = useState('All');
  const [toast, setToast] = useState('');
  const { orderUpdateFlag } = useSocket();

  const orderStatuses = ['All', 'Pending', 'Confirmed', 'Dispatched', 'Delivered', 'Rejected'];
  const paymentStatuses = ['All', 'Paid', 'COD', 'Pending'];

  useEffect(() => {
    fetchOrders();
  }, []);

  // Refetch orders when a real-time order update arrives
  useEffect(() => {
    if (orderUpdateFlag) {
      fetchOrders();
      setToast('Orders updated in real-time');
      const timer = setTimeout(() => setToast(''), 4000);
      return () => clearTimeout(timer);
    }
  }, [orderUpdateFlag]);

  useEffect(() => {
    filterOrders();
  }, [orders, statusFilter, paymentFilter]);

  const fetchOrders = async () => {
    try {
      setLoading(true);
      const response = await orderService.getOrders();
      setOrders(response.data || []);
      setError('');
    } catch (err) {
      const friendlyMsg = err.message?.includes('Network Error')
        ? 'Failed to load data. Please check your connection and try again.'
        : err.message?.includes('500')
          ? 'Something went wrong on our end. Please try again later.'
          : err.message || 'Failed to load orders. Please try again later.';
      setError(friendlyMsg);
    } finally {
      setLoading(false);
    }
  };

  const filterOrders = () => {
    let filtered = [...orders];

    if (statusFilter !== 'All') {
      filtered = filtered.filter(order => order.orderStatus === statusFilter);
    }

    if (paymentFilter !== 'All') {
      filtered = filtered.filter(order => order.paymentStatus === paymentFilter);
    }

    setFilteredOrders(filtered);
  };

  const handleAcceptOrder = async (orderId) => {
    try {
      await orderService.acceptOrder(orderId);
      fetchOrders();
    } catch (err) {
      setError('Failed to accept order. Please try again.');
    }
  };

  const handleRejectOrder = async (orderId) => {
    if (!window.confirm('Are you sure you want to reject this order?')) {
      return;
    }

    try {
      await orderService.rejectOrder(orderId);
      fetchOrders();
    } catch (err) {
      setError('Failed to reject order. Please try again.');
    }
  };

  const handleStatusChange = async (orderId, newStatus) => {
    try {
      await orderService.updateOrderStatus(orderId, newStatus);
      fetchOrders();
    } catch (err) {
      setError('Failed to update order status. Please try again.');
    }
  };

  // ── Status badge classes (Bootstrap) ───────────────────────────────────
  const getStatusBadge = (status) => {
    const classes = {
      Pending: 'bg-warning text-dark',
      Confirmed: 'bg-primary',
      Dispatched: 'bg-info text-dark',
      Delivered: 'bg-success',
      Rejected: 'bg-danger',
    };
    return classes[status] || 'bg-secondary';
  };

  const getPaymentBadge = (payment) => {
    const classes = {
      Paid: 'bg-success',
      COD: 'bg-secondary',
      Pending: 'bg-warning text-dark',
    };
    return classes[payment] || 'bg-secondary';
  };

  // ── Status dot color for badges ────────────────────────────────────────
  const getStatusDot = (status) => {
    const dots = {
      Pending: '#f59e0b',
      Confirmed: '#3b82f6',
      Dispatched: '#6366f1',
      Delivered: '#10b981',
      Rejected: '#ef4444',
    };
    return dots[status] || '#9ca3af';
  };

  const getPaymentDot = (payment) => {
    const dots = {
      Paid: '#10b981',
      COD: '#6b7280',
      Pending: '#f59e0b',
    };
    return dots[payment] || '#9ca3af';
  };

  // ── Left border accent class per status ────────────────────────────────
  const getCardAccent = (status) => {
    const classes = {
      Pending: 'pending',
      Confirmed: 'confirmed',
      Dispatched: 'dispatched',
      Delivered: 'delivered',
      Rejected: 'rejected',
    };
    return classes[status] || '';
  };

  const formatDate = (dateString) => {
    const date = new Date(dateString);
    return date.toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  };

  const hasActiveFilters = statusFilter !== 'All' || paymentFilter !== 'All';

  const clearFilters = () => {
    setStatusFilter('All');
    setPaymentFilter('All');
  };

  // ── Smart contextual action buttons (no duplicate dropdown) ───────────
  const renderOrderActions = (order) => {
    if (order.orderStatus === 'Pending') {
      return (
        <div className="d-flex flex-column flex-sm-row gap-2">
          <button
            onClick={() => handleAcceptOrder(order._id)}
            className="btn-gradient btn-accept w-100 w-sm-auto"
          >
            <i className="bi bi-check-circle me-1"></i> Accept
          </button>
          <button
            onClick={() => handleRejectOrder(order._id)}
            className="btn-gradient btn-reject w-100 w-sm-auto"
          >
            <i className="bi bi-x-circle me-1"></i> Reject
          </button>
        </div>
      );
    }

    if (order.orderStatus === 'Confirmed') {
      return (
        <button
          onClick={() => handleStatusChange(order._id, 'Dispatched')}
          className="btn-gradient btn-dispatch"
        >
          <i className="bi bi-truck me-1"></i> Mark as Dispatched
        </button>
      );
    }

    if (order.orderStatus === 'Dispatched') {
      return (
        <button
          onClick={() => handleStatusChange(order._id, 'Delivered')}
          className="btn-gradient btn-accept"
        >
          <i className="bi bi-check2-circle me-1"></i> Mark as Delivered
        </button>
      );
    }

    // Terminal states — status confirmation on the right side
    if (order.orderStatus === 'Delivered') {
      return (
        <div className="status-done delivered">
          <i className="bi bi-check-circle-fill"></i> Delivered
        </div>
      );
    }

    if (order.orderStatus === 'Rejected') {
      return (
        <div className="status-done rejected">
          <i className="bi bi-x-circle-fill"></i> Rejected
        </div>
      );
    }

    return null;
  };

  // Bootstrap order ticket card
  const renderOrderCard = (order) => (
    <div key={order._id} className={`card order-card mb-3 ${getCardAccent(order.orderStatus)}`}>
      {/* Card Header */}
      <div className="card-header order-card-header d-flex justify-content-between align-items-center">
        <span className="order-id-wrap">
          <span className="order-id-prefix">Order #</span>
          <span className="order-id-value">{order.orderId}</span>
        </span>
        <div className="d-flex gap-2">
          <span className={`badge rounded-pill ${getStatusBadge(order.orderStatus)}`}>
            <span className="badge-dot" style={{ background: getStatusDot(order.orderStatus) }}></span>
            {order.orderStatus}
          </span>
          <span className={`badge rounded-pill ${getPaymentBadge(order.paymentStatus)}`}>
            <span className="badge-dot" style={{ background: getPaymentDot(order.paymentStatus) }}></span>
            {order.paymentStatus}
          </span>
        </div>
      </div>

      {/* Card Body */}
      <div className="card-body order-card-body">
        {/* Mini Stat Grid */}
        <div className="stat-grid">
          <div className="stat-box">
            <span className="stat-icon" style={{ color: '#6b7280' }}>👤</span>
            <div className="stat-label">Customer</div>
            <div className="stat-value text-truncate">{order.customerName}</div>
          </div>
          <div className="stat-box">
            <span className="stat-icon" style={{ color: '#3b82f6' }}>📞</span>
            <div className="stat-label">Contact</div>
            <div className="stat-value text-truncate">{order.contactNumber || 'N/A'}</div>
          </div>
          <div className="stat-box">
            <span className="stat-icon" style={{ color: '#059669' }}>💰</span>
            <div className="stat-label">Total</div>
            <div className="stat-value total">Rs. {order.totalAmount}</div>
          </div>
          <div className="stat-box">
            <span className="stat-icon" style={{ color: '#8b5cf6' }}>📅</span>
            <div className="stat-label">Date</div>
            <div className="stat-value">{formatDate(order.createdAt)}</div>
          </div>
        </div>

        {/* Order Items */}
        <div className="card-section">
          <div className="section-header">
            <span>🛒</span> Order Items
          </div>
          {order.medicines.map((med, index) => (
            <div key={index} className="medicine-row">
              <div className="d-flex align-items-center gap-2">
                <span className="medicine-icon">💊</span>
                <div>
                  <div className="medicine-name">{med.name}</div>
                  <div className="medicine-price">Rs. {med.price} each</div>
                </div>
              </div>
              <span className="medicine-qty">×{med.quantity}</span>
            </div>
          ))}
        </div>

        {/* Delivery Address */}
        <div className="card-section">
          <div className="section-header">
            <span>📍</span> Delivery Address
          </div>
          {order.deliveryAddress ? (
            <div className="address-box">
              <span className="address-pin">📍</span>
              <span className="address-text">
                {order.deliveryAddress.street}, {order.deliveryAddress.city},{' '}
                {order.deliveryAddress.state} - {order.deliveryAddress.zipCode}
              </span>
            </div>
          ) : (
            <div className="address-box">
              <span className="address-pin">📍</span>
              <span className="address-text">No delivery address provided</span>
            </div>
          )}
        </div>
      </div>

      {/* Action Footer */}
      <div className="card-footer-bar">
        {renderOrderActions(order)}
      </div>
    </div>
  );

  return (
    <div className="orders-page">
      {/* ── Page Header ── */}
      <div className="orders-header-bar">
        <div className="d-flex align-items-center gap-2">
          <div className="orders-header-icon">
            <i className="bi bi-clipboard2-check"></i>
          </div>
          <div>
            <h4 className="orders-title mb-0">Manage Orders</h4>
            <small className="orders-subtitle">View, accept, reject and track customer orders</small>
          </div>
        </div>
        <div className="orders-accent"></div>
      </div>

      <div className="orders-content">
        {error && (
          <div className="alert alert-danger py-2 small mb-3">
            {error}
          </div>
        )}

        {toast && (
          <div className="alert alert-success py-2 small mb-3 d-flex align-items-center gap-2">
            <i className="bi bi-bell-fill"></i>
            <span>{toast}</span>
          </div>
        )}

        {/* ── Filter Bar ── */}
        <div className="filter-bar">
          <div className="filter-header">
            <i className="bi bi-funnel"></i> Filters
          </div>
          <div className="filter-row">
            <div className="filter-group">
              <label htmlFor="statusFilter" className="filter-label">
                Order Status
              </label>
              <div className="filter-select-wrapper">
                <select
                  id="statusFilter"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="filter-select"
                >
                  {orderStatuses.map(status => (
                    <option key={status} value={status}>{status}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="filter-group">
              <label htmlFor="paymentFilter" className="filter-label">
                Payment Status
              </label>
              <div className="filter-select-wrapper">
                <select
                  id="paymentFilter"
                  value={paymentFilter}
                  onChange={(e) => setPaymentFilter(e.target.value)}
                  className="filter-select"
                >
                  {paymentStatuses.map(status => (
                    <option key={status} value={status}>{status}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {hasActiveFilters && (
            <button
              onClick={clearFilters}
              className="clear-btn"
            >
              <i className="bi bi-x-circle me-1"></i> Clear Filters
            </button>
          )}
        </div>

        {/* ── Content ── */}
        {loading ? (
          /* Skeleton loading cards */
          <div>
            {[1, 2, 3].map((i) => (
              <div key={i} className="card order-card mb-3">
                <div className="card-header order-card-header">
                  <div className="d-flex justify-content-between align-items-center">
                    <div className="skeleton-block" style={{ width: '110px', height: '20px' }}></div>
                    <div className="d-flex gap-2">
                      <div className="skeleton-block" style={{ width: '60px', height: '20px', borderRadius: '999px' }}></div>
                      <div className="skeleton-block" style={{ width: '50px', height: '20px', borderRadius: '999px' }}></div>
                    </div>
                  </div>
                </div>
                <div className="card-body order-card-body">
                  <div className="stat-grid">
                    {[1, 2, 3, 4].map((j) => (
                      <div key={j} className="stat-box">
                        <div className="skeleton-block" style={{ width: '24px', height: '18px' }}></div>
                        <div className="skeleton-block mt-2" style={{ width: '50%', height: '10px' }}></div>
                        <div className="skeleton-block mt-1" style={{ width: '70%', height: '14px' }}></div>
                      </div>
                    ))}
                  </div>
                  <div className="skeleton-block mt-4" style={{ width: '120px', height: '14px' }}></div>
                  <div className="skeleton-block mt-2" style={{ width: '80%', height: '13px' }}></div>
                  <div className="skeleton-block mt-2" style={{ width: '60%', height: '13px' }}></div>
                  <div className="skeleton-block mt-4" style={{ width: '140px', height: '14px' }}></div>
                  <div className="skeleton-block mt-2" style={{ width: '70%', height: '40px', borderRadius: '10px' }}></div>
                </div>
                <div className="card-footer-bar">
                  <div className="skeleton-block" style={{ width: '120px', height: '36px', borderRadius: '8px' }}></div>
                </div>
              </div>
            ))}
          </div>
        ) : filteredOrders.length === 0 ? (
          /* Empty state */
          <div className="orders-empty-card">
            <div className="orders-empty-icon">
              <i className="bi bi-inbox"></i>
            </div>
            <h5 className="orders-empty-title">No orders found</h5>
            <p className="orders-empty-text">New orders will appear here when customers place them</p>
          </div>
        ) : (
          /* Orders list */
          <div>
            {filteredOrders.map((order) => renderOrderCard(order))}
          </div>
        )}
      </div>

      {/* ── Scoped CSS overrides ── */}
      <style>{`
        .orders-page {
          background: #f0f2f5;
          min-height: 100vh;
          overflow-x: hidden;
          max-width: 1200px;
          margin: 0 auto;
          box-sizing: border-box;
        }

        /* ── Page Header ── */
        .orders-header-bar {
          background: #ffffff;
          border-bottom: 1px solid #e8eaed;
          padding: 20px 24px;
          margin-bottom: 20px;
        }

        .orders-header-icon {
          width: 40px;
          height: 40px;
          border-radius: 10px;
          background: #ecfdf5;
          color: #059669;
          font-size: 20px;
          display: flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
        }

        .orders-title {
          font-size: 22px;
          font-weight: 700;
          color: #111827;
        }

        .orders-subtitle {
          font-size: 13px;
          color: #6b7280;
        }

        .orders-accent {
          width: 40px;
          height: 3px;
          background: #10b981;
          border-radius: 2px;
          margin-top: 8px;
        }

        .orders-content {
          padding: 0 24px 24px 24px;
        }

        /* ── Filter Bar ── */
        .filter-bar {
          background: white;
          border: 1px solid #e2e8f0;
          border-radius: 16px;
          padding: 20px 24px;
          box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04);
          margin-bottom: 20px;
        }

        .filter-header {
          font-size: 11px;
          font-weight: 700;
          color: #94a3b8;
          text-transform: uppercase;
          letter-spacing: 1px;
          margin-bottom: 16px;
          display: flex;
          align-items: center;
          gap: 8px;
        }

        .filter-row {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 16px;
        }

        .filter-group {
          display: flex;
          flex-direction: column;
          gap: 6px;
        }

        .filter-label {
          font-size: 13px;
          font-weight: 600;
          color: #475569;
          display: flex;
          align-items: center;
          gap: 6px;
        }

        .filter-select-wrapper {
          position: relative;
        }

        .filter-select {
          appearance: none;
          -webkit-appearance: none;
          width: 100%;
          height: 44px;
          padding: 0 40px 0 14px;
          font-size: 14px;
          font-weight: 500;
          color: #1e293b;
          background: #f8fafc;
          border: 1px solid #e2e8f0;
          border-radius: 10px;
          cursor: pointer;
          transition: all 0.15s ease;
        }

        .filter-select:hover {
          background: #f1f5f9;
          border-color: #cbd5e1;
        }

        .filter-select:focus {
          outline: none;
          border-color: #10b981;
          background: white;
          box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.12);
        }

        /* Custom dropdown arrow */
        .filter-select-wrapper::after {
          content: "▼";
          position: absolute;
          right: 14px;
          top: 50%;
          transform: translateY(-50%);
          font-size: 10px;
          color: #64748b;
          pointer-events: none;
        }

        .clear-btn {
          margin-top: 16px;
          padding: 8px 16px;
          font-size: 13px;
          font-weight: 600;
          color: #64748b;
          background: transparent;
          border: 1px solid #e2e8f0;
          border-radius: 8px;
          cursor: pointer;
          transition: all 0.15s ease;
        }

        .clear-btn:hover {
          background: #f1f5f9;
          color: #475569;
          border-color: #cbd5e1;
        }

        /* ── Order Card Shell (unchanged) ── */
        .order-card {
          background: #ffffff;
          border: 1px solid #e8eaed;
          border-radius: 12px;
          box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08), 0 1px 2px rgba(0, 0, 0, 0.04);
          transition: transform 0.15s ease, box-shadow 0.15s ease;
          overflow: hidden;
        }

        .order-card:hover {
          transform: translateY(-2px);
          box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
        }

        .order-card.pending { border-left: 4px solid #f59e0b; }
        .order-card.confirmed { border-left: 4px solid #3b82f6; }
        .order-card.dispatched { border-left: 4px solid #6366f1; }
        .order-card.delivered { border-left: 4px solid #10b981; }
        .order-card.rejected { border-left: 4px solid #ef4444; }

        /* ── Card Header ── */
        .order-card-header {
          padding: 12px 16px;
          border-bottom: 1px solid #f3f4f6;
          background: #fafbfc;
        }

        .order-id-wrap {
          display: inline-flex;
          align-items: baseline;
          gap: 4px;
        }

        .order-id-prefix {
          font-size: 12px;
          color: #9ca3af;
        }

        .order-id-value {
          font-family: 'SF Mono', Monaco, monospace;
          font-size: 14px;
          color: #374151;
          font-weight: 600;
        }

        .badge {
          font-weight: 600;
          padding: 0.35em 0.65em;
          font-size: 0.75em;
          display: inline-flex;
          align-items: center;
          gap: 5px;
        }

        .badge-dot {
          width: 6px;
          height: 6px;
          border-radius: 50%;
          display: inline-block;
          flex-shrink: 0;
        }

        /* ── Card Body ── */
        .order-card-body {
          padding: 16px;
        }

        /* ── Mini Stat Grid ── */
        .stat-grid {
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          gap: 12px;
          margin-bottom: 16px;
        }

        .stat-box {
          background: #f8fafc !important;
          border: 1px solid #cbd5e1 !important;
          border-radius: 10px;
          padding: 14px 16px;
          min-width: 0;
        }

        .stat-icon {
          color: #475569 !important;
          font-size: 18px !important;
          margin-bottom: 6px !important;
          display: block !important;
        }

        .stat-label {
          color: #334155 !important;
          font-size: 11px !important;
          text-transform: uppercase !important;
          letter-spacing: 0.5px !important;
          margin-bottom: 4px !important;
          display: block !important;
          font-weight: 500 !important;
        }

        .stat-value {
          color: #0f172a !important;
          font-size: 15px !important;
          font-weight: 700 !important;
          display: block !important;
        }

        .stat-value.total {
          color: #059669 !important;
          font-size: 18px !important;
        }

        /* Force dark text inside stat boxes regardless of inherited white */
        .stat-box * {
          color: inherit !important;
        }
        .stat-box .stat-label { color: #334155 !important; }
        .stat-box .stat-value { color: #0f172a !important; }
        .stat-box .stat-value.total { color: #059669 !important; }

        /* ── Sections ── */
        .card-section {
          margin-bottom: 16px;
        }

        .section-header {
          font-size: 13px;
          font-weight: 700;
          color: #1e293b;
          margin-bottom: 12px;
          display: flex;
          align-items: center;
          gap: 8px;
        }

        /* ── Medicine Rows ── */
        .medicine-row {
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 12px 16px;
          background: #f8fafc;
          border: 1px solid #e2e8f0;
          border-radius: 10px;
          margin-bottom: 8px;
          border-style: solid !important;
        }

        .medicine-row:last-child {
          margin-bottom: 0;
        }

        .medicine-icon {
          font-size: 16px;
        }

        .medicine-name {
          font-weight: 600;
          color: #1e293b;
          font-size: 14px;
        }

        .medicine-price {
          font-size: 12px;
          color: #64748b;
          margin-top: 2px;
        }

        .medicine-qty {
          background: #dbeafe;
          color: #1e40af;
          font-size: 12px;
          font-weight: 700;
          padding: 4px 12px;
          border-radius: 999px;
          white-space: nowrap;
        }

        /* ── Address Box ── */
        .address-box {
          background: linear-gradient(135deg, #f0fdf4, #ffffff);
          border: 1px solid #bbf7d0;
          border-radius: 10px;
          padding: 12px 16px;
          display: flex;
          align-items: flex-start;
          gap: 10px;
        }

        .address-pin {
          font-size: 16px;
          flex-shrink: 0;
        }

        .address-text {
          font-size: 13px;
          color: #334155;
          line-height: 1.6;
          font-weight: 500;
        }

        /* ── Action Footer ── */
        .card-footer-bar {
          background: #f8fafc;
          border-top: 1px solid #e2e8f0;
          padding: 14px 16px;
          display: flex;
          justify-content: space-between;
          align-items: center;
          border-radius: 0 0 12px 12px;
        }

        .btn-gradient {
          border: none;
          padding: 10px 24px;
          border-radius: 8px;
          font-weight: 600;
          font-size: 13px;
          color: white;
          cursor: pointer;
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
          transition: all 0.15s ease;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 4px;
        }

        .btn-gradient:hover {
          transform: translateY(-1px);
          filter: brightness(1.1);
        }

        .btn-accept {
          background: linear-gradient(135deg, #10b981, #059669);
          box-shadow: 0 2px 8px rgba(16, 185, 129, 0.3);
        }

        .btn-reject {
          background: linear-gradient(135deg, #ef4444, #dc2626);
          box-shadow: 0 2px 8px rgba(239, 68, 68, 0.3);
        }

        .btn-dispatch {
          background: linear-gradient(135deg, #3b82f6, #2563eb);
          box-shadow: 0 2px 8px rgba(59, 130, 246, 0.3);
        }

        .status-done {
          display: flex;
          align-items: center;
          gap: 6px;
          font-weight: 600;
          font-size: 14px;
        }

        .status-done.delivered {
          color: #059669;
        }

        .status-done.rejected {
          color: #dc2626;
        }

        /* ── Empty State ── */
        .orders-empty-card {
          background: #ffffff;
          border: 1px solid #e8eaed;
          border-radius: 12px;
          box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
          padding: 64px 24px;
          text-align: center;
        }

        .orders-empty-icon {
          width: 80px;
          height: 80px;
          margin: 0 auto 16px;
          border-radius: 50%;
          background: #f3f4f6;
          color: #9ca3af;
          font-size: 36px;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        .orders-empty-title {
          font-size: 18px;
          font-weight: 600;
          color: #374151;
          margin: 0 0 8px 0;
        }

        .orders-empty-text {
          font-size: 13px;
          color: #9ca3af;
          margin: 0;
        }

        /* ── Skeleton ── */
        .skeleton-block {
          background: #e5e7eb;
          border-radius: 4px;
          animation: orders-pulse 1.5s ease-in-out infinite;
        }

        @keyframes orders-pulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.5; }
        }

        /* ── Responsive ── */
        @media (max-width: 767.98px) {
          .orders-header-bar {
            padding: 16px;
          }

          .orders-content {
            padding: 0 16px 16px 16px;
          }

          .stat-grid {
            grid-template-columns: repeat(2, 1fr);
            gap: 10px;
          }
        }

        @media (max-width: 575.98px) {
          .w-sm-auto {
            width: 100% !important;
          }

          .orders-header-bar {
            padding: 14px;
          }

          .orders-content {
            padding: 0 12px 12px 12px;
          }

          .stat-grid {
            gap: 10px;
          }

          .card-footer-bar {
            flex-direction: column;
            align-items: stretch;
            gap: 8px;
          }

          .card-footer-bar .btn-gradient {
            width: 100%;
          }
        }

        @media (max-width: 480px) {
          .filter-row {
            grid-template-columns: 1fr;
          }

          .filter-bar {
            padding: 16px;
          }
        }
      `}</style>
    </div>
  );
}

export default Orders;