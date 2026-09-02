import { useState, useEffect } from 'react';
import api from '../services/api';
import { useSocket } from '../context/SocketContext';

/**
 * How many assigned orders are still waiting on this cashier to even start
 * (status 'Assigned', not yet Preparing/Ready) — the nav badge for "My
 * Orders". Same refresh strategy as this session's other small unread hooks:
 * refetch on the socket's assignedOrders queue changing (a fresh assignment)
 * or an order updating, 30s poll as a fallback.
 */
export default function useAssignedOrdersCount() {
    const { assignedOrders, orderUpdateFlag } = useSocket();
    const [count, setCount] = useState(0);

    useEffect(() => {
        let ignore = false;

        const load = async () => {
            try {
                const res = await api.get('/cashier/my-orders');
                if (!ignore) {
                    const waiting = (res.data?.data || []).filter((o) => o.orderStatus === 'Assigned').length;
                    setCount(waiting);
                }
            } catch {
                if (!ignore) setCount(0);
            }
        };

        load();
        const timer = setInterval(load, 30000);

        return () => {
            ignore = true;
            clearInterval(timer);
        };
    }, [assignedOrders, orderUpdateFlag]);

    return count;
}
