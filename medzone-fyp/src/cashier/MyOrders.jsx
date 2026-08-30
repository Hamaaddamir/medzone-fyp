import { useState, useEffect, useRef } from 'react';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import './MyOrders.css';

export default function MyOrders() {
  const { user } = useAuth();
  const { assignedOrders, clearAssignedOrder } = useSocket();

  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState({});
  const [error, setError] = useState('');
  const fetchedRef = useRef(false);

  const fetchOrders = async () => {
    try {
      const res = await api.get('/cashier/my-orders');
      const list = res.data?.data || [];
      // Safety: only show orders assigned to this cashier
      setOrders(list.filter((o) => o.assignedTo?.toString() === user?._id));
      setError('');
    } catch (err) {
      setError('Failed to load orders: ' + (err.response?.data?.message || err.message));
    } finally {
      setLoading(false);
    }
  };

  // Initial fetch on mount
  useEffect(() => {
    if (!fetchedRef.current) {
      fetchedRef.current = true;
      fetchOrders();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Real-time: prepend newly assigned orders
  useEffect(() => {
    if (!assignedOrders || assignedOrders.length === 0) return;
    assignedOrders.forEach((data) => {
      const orderId = data.orderId || data._id;
      if (orderId) {
        alert('New order assigned: #' + (data.orderIdDisplay || orderId));
        setOrders((prev) => {
          const exists = prev.some((o) => (o._id || o.orderId) === orderId);
          if (exists) return prev;
          const pseudo = {
            _id: orderId,
            orderId: data.orderIdDisplay,
            customerName: data.customerName,
            items: data.items || [],
            totalAmount: data.totalAmount,
            orderStatus: 'Assigned',
            assignedAt: data.assignedAt || new Date()
          };
          return [pseudo, ...prev];
        });
      }
      clearAssignedOrder(orderId);
    });
  }, [assignedOrders, clearAssignedOrder]);

  // Auto-refresh every 30s
  useEffect(() => {
    const id = setInterval(() => {
      fetchOrders();
    }, 30000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const getItemsText = (o) => {
    const items = o && (o.items || o.medicines || []);
    if (!items.length) return 'No items';
    return items.map((it) => (it.name || '') + ' × ' + (it.quantity || 0)).join(', ');
  };

  const formatDate = (d) => {
    if (!d) return '';
    const date = new Date(d);
    return isNaN(date) ? '' : date.toLocaleDateString();
  };

  const getCardAccent = (status) => {
    if (status === 'Assigned') return '#3b82f6';
    if (status === 'Preparing') return '#f59e0b';
    if (status === 'Ready') return '#10b981';
    return '#d1d5db';
  };

  const getStatusStyle = (status) => {
    if (status === 'Assigned') return { background: '#dbeafe', color: '#1e40af' };
    if (status === 'Preparing') return { background: '#fef3c7', color: '#92400e' };
    if (status === 'Ready') return { background: '#d1fae5', color: '#065f46' };
    return { background: '#e5e7eb', color: '#374151' };
  };

  const handleAction = async (order, nextStatus) => {
    setActionLoading((prev) => ({ ...prev, [order._id]: true }));
    try {
      const endpoint = nextStatus === 'Preparing'
        ? `/cashier/orders/${order._id}/prepare`
        : `/cashier/orders/${order._id}/ready`;
      await api.put(endpoint);
      // Update status locally (no refetch needed)
      setOrders((prev) => prev.map((o) => (o._id === order._id ? { ...o, orderStatus: nextStatus } : o)));
      alert('Order marked as ' + nextStatus);
    } catch (err) {
      alert('Failed: ' + (err.response?.data?.message || err.message));
    } finally {
      setActionLoading((prev) => ({ ...prev, [order._id]: false }));
    }
  };

  const renderFooter = (order) => {
    const status = order.orderStatus;
    if (status === 'Assigned') {
      const busy = actionLoading[order._id];
      return (
        <button
          className="mo-btn btn-start"
          disabled={busy}
          onClick={() => handleAction(order, 'Preparing')}
        >
          {busy ? '⏳ Working...' : '▶️ Start Preparing'}
        </button>
      );
    }
    if (status === 'Preparing') {
      const busy = actionLoading[order._id];
      return (
        <button
          className="mo-btn btn-ready"
          disabled={busy}
          onClick={() => handleAction(order, 'Ready')}
        >
          {busy ? '⏳ Updating...' : '✅ Mark as Ready'}
        </button>
      );
    }
    if (status === 'Ready') {
      return <span className="mo-wait">⏳ Waiting for manager to dispatch</span>;
    }
    return null;
  };
  return (
    <div className="mo-page">
      {loading && orders.length === 0 ? (
        
        <div className="mo-list">
          {[1, 2, 3, 4].map((i) => (
            <div className="mo-card" key={i} style={{ borderLeftColor: '#d1d5db' }}>
              <div className="mo-card-header">
                <div className="skeleton-block" style={{ width: '120px', height: '20px' }} />
                <div className="skeleton-block" style={{ width: '80px', height: '20px' }} />
              </div>
              <div className="mo-card-body">
                <div className="skeleton-block" style={{ width: '60%', height: '20px', marginBottom: '10px' }} />
                <div className="skeleton-block" style={{ width: '80%', height: '16px', marginBottom: '8px' }} />
                <div className="skeleton-block" style={{ width: '70%', height: '16px' }} />
              </div>
              <div className="mo-card-footer">
                <div className="skeleton-block" style={{ width: '140px', height: '36px', borderRadius: '8px' }} />
              </div>
            </div>
          ))}
        </div>
      ) : orders.length === 0 ? (
        
        <div className="mo-empty-card">
          <div className="mo-empty-icon">📭</div>
          <div className="mo-empty-title">No orders assigned yet</div>
          <div className="mo-empty-text">Orders assigned by your manager will appear here</div>
        </div>
      ) : (
        <div className="mo-list">
          {orders.map((order) => (
            <div className="mo-card" key={order._id} style={{ borderLeft: '4px solid ' + getCardAccent(order.orderStatus) }}>
              <div className="mo-card-header">
                <span className="mo-id-badge">#{order.orderId || order._id}</span>
                <span className="mo-status-pill" style={getStatusStyle(order.orderStatus)}>{order.orderStatus}</span>
              </div>
              <div className="mo-card-body">
                <div className="mo-customer">{order.customerName || 'Customer'}</div>
                <div className="mo-total">Total: Rs {order.totalAmount}</div>
                <div className="mo-items">🛒 Items: {getItemsText(order)}</div>
                <div className="mo-date">📅 Assigned: {formatDate(order.assignedAt || order.createdAt)}</div>
              </div>
              <div className="mo-card-footer">
                {renderFooter(order)}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
