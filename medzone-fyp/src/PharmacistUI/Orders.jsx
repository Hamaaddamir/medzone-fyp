import { useState, useEffect } from 'react';
import orderService from '../services/order.service';
import "./pharmacist.css";

function Orders() {
  const [orders, setOrders] = useState([]);
  const [filteredOrders, setFilteredOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [paymentFilter, setPaymentFilter] = useState('All');

  const orderStatuses = ['All', 'Pending', 'Confirmed', 'Dispatched', 'Delivered', 'Rejected'];
  const paymentStatuses = ['All', 'Paid', 'COD', 'Pending'];

  useEffect(() => {
    fetchOrders();
  }, []);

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
      setError(err.message || 'Failed to fetch orders');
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
      setError(err.message || 'Failed to accept order');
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
      setError(err.message || 'Failed to reject order');
    }
  };

  const handleStatusChange = async (orderId, newStatus) => {
    try {
      await orderService.updateOrderStatus(orderId, newStatus);
      fetchOrders();
    } catch (err) {
      setError(err.message || 'Failed to update order status');
    }
  };

  const getStatusColor = (status) => {
    const colors = {
      Pending: 'status-pending',
      Confirmed: 'status-confirmed',
      Dispatched: 'status-dispatched',
      Delivered: 'status-delivered',
      Rejected: 'status-rejected',
    };
    return colors[status] || '';
  };

  const getPaymentColor = (payment) => {
    const colors = {
      Paid: 'payment-paid',
      COD: 'payment-cod',
      Pending: 'payment-pending',
    };
    return colors[payment] || '';
  };

  return (
    <>


      <div className="pharmacist-container">
        <div className="page-header">
          <h2>Manage Orders</h2>
          <div className="order-stats">
            <div className="stat-item">
              <span className="stat-label">Total Orders:</span>
              <span className="stat-value">{orders.length}</span>
            </div>
            <div className="stat-item">
              <span className="stat-label">Pending:</span>
              <span className="stat-value">{orders.filter(o => o.orderStatus === 'Pending').length}</span>
            </div>
          </div>
        </div>

        {error && <div className="error-message">{error}</div>}

        {/* Filters */}
        <div className="filters-container">
          <div className="filter-group">
            <label htmlFor="statusFilter">Order Status:</label>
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

          <div className="filter-group">
            <label htmlFor="paymentFilter">Payment Status:</label>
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

        {loading ? (
          <div className="loading">Loading orders...</div>
        ) : filteredOrders.length === 0 ? (
          <div className="empty-state">
            <p>No orders found matching the selected filters.</p>
          </div>
        ) : (
          <div className="orders-list">
            {filteredOrders.map((order) => (
              <div key={order._id} className="order-card">
                <div className="order-header">
                  <div className="order-id">
                    <strong>Order ID:</strong> {order.orderId}
                  </div>
                  <div className="order-badges">
                    <span className={`badge ${getStatusColor(order.orderStatus)}`}>
                      {order.orderStatus}
                    </span>
                    <span className={`badge ${getPaymentColor(order.paymentStatus)}`}>
                      {order.paymentStatus}
                    </span>
                  </div>
                </div>

                <div className="order-body">
                  <div className="order-info">
                    <div className="info-item">
                      <span className="label">Customer:</span>
                      <span className="value">{order.customerName}</span>
                    </div>
                    <div className="info-item">
                      <span className="label">Contact:</span>
                      <span className="value">{order.contactNumber || 'N/A'}</span>
                    </div>
                    <div className="info-item">
                      <span className="label">Total Amount:</span>
                      <span className="value total-amount">Rs. {order.totalAmount}</span>
                    </div>
                    <div className="info-item">
                      <span className="label">Order Date:</span>
                      <span className="value">
                        {new Date(order.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                  </div>

                  {/* Medicines Ordered */}
                  <div className="order-medicines">
                    <h4>Medicines Ordered:</h4>
                    <ul>
                      {order.medicines.map((med, index) => (
                        <li key={index}>
                          {med.name} - Qty: {med.quantity} - Rs. {med.price} each
                        </li>
                      ))}
                    </ul>
                  </div>

                  {/* Delivery Address */}
                  {order.deliveryAddress && (
                    <div className="order-address">
                      <h4>Delivery Address:</h4>
                      <p>
                        {order.deliveryAddress.street}, {order.deliveryAddress.city},
                        {order.deliveryAddress.state} - {order.deliveryAddress.zipCode}
                      </p>
                    </div>
                  )}
                </div>

                <div className="order-actions">
                  {order.orderStatus === 'Pending' && (
                    <>
                      <button
                        onClick={() => handleAcceptOrder(order._id)}
                        className="btn-accept"
                      >
                        Accept Order
                      </button>
                      <button
                        onClick={() => handleRejectOrder(order._id)}
                        className="btn-reject"
                      >
                        Reject Order
                      </button>
                    </>
                  )}

                  {order.orderStatus === 'Confirmed' && (
                    <button
                      onClick={() => handleStatusChange(order._id, 'Dispatched')}
                      className="btn-dispatch"
                    >
                      Mark as Dispatched
                    </button>
                  )}

                  {order.orderStatus === 'Dispatched' && (
                    <button
                      onClick={() => handleStatusChange(order._id, 'Delivered')}
                      className="btn-deliver"
                    >
                      Mark as Delivered
                    </button>
                  )}

                  {/* Status Dropdown for manual override */}
                  {order.orderStatus !== 'Delivered' && order.orderStatus !== 'Rejected' && (
                    <div className="status-change">
                      <label htmlFor={`status-${order._id}`}>Change Status:</label>
                      <select
                        id={`status-${order._id}`}
                        value={order.orderStatus}
                        onChange={(e) => handleStatusChange(order._id, e.target.value)}
                        className="status-select"
                      >
                        <option value="Pending">Pending</option>
                        <option value="Confirmed">Confirmed</option>
                        <option value="Dispatched">Dispatched</option>
                        <option value="Delivered">Delivered</option>
                        <option value="Rejected">Rejected</option>
                      </select>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

export default Orders;
