import { useState, useEffect } from 'react';
import riderService from '../services/rider.service';
import { useSocket } from '../context/SocketContext';

/**
 * A rider's chat unread total: manager + customer of the active delivery, the
 * only two threads a rider's Chat page ever offers. Sourced from
 * GET /rider/my-deliveries?scope=active, which already carries
 * unreadFromManager/unreadFromCustomer for exactly this reason — no separate
 * endpoint needed.
 *
 * The 60s poll only bumps `tick`; it does not own the fetch. Keying the interval
 * on the socket flags rebuilt it, and fired an extra refetch, on every event.
 */
export default function useRiderChatUnread() {
    const { newMessageFlag, orderUpdateFlag } = useSocket();
    const [unread, setUnread] = useState({ manager: 0, customer: 0 });
    const [tick, setTick] = useState(0);

    // The interval belongs to the mount, not to message or order traffic.
    useEffect(() => {
        const timer = setInterval(() => setTick((t) => t + 1), 60000);
        return () => clearInterval(timer);
    }, []);

    useEffect(() => {
        let ignore = false;

        const load = async () => {
            try {
                const res = await riderService.getDeliveries({ scope: 'active' });
                const active = (res?.data || [])[0];
                if (!ignore) {
                    setUnread({
                        manager: active?.unreadFromManager || 0,
                        customer: active?.unreadFromCustomer || 0,
                    });
                }
            } catch {
                if (!ignore) setUnread({ manager: 0, customer: 0 });
            }
        };

        load();
        return () => { ignore = true; };
    }, [tick, newMessageFlag, orderUpdateFlag]);

    return unread;
}
