import { useState, useEffect } from 'react';
import api from '../services/api';
import { useSocket } from '../context/SocketContext';

/**
 * Unread total across a user's plain direct conversations (GET /chat/conversations
 * — every counterparty role, not one directory). Used for the "Customer" card's
 * badge, since that card is the generic direct-message inbox, not a directory
 * of potential contacts the way Team/CEO/Rider are.
 *
 * The 60s poll only bumps `tick`; it does not own the fetch. Both used to live in
 * one effect keyed on `newMessageFlag`, so every inbound message tore down and
 * rebuilt the interval AND fired an immediate extra refetch — and with three of
 * these hooks mountable at once, one message could trigger four list refetches,
 * each an O(conversations) fan-out on the server.
 */
export default function useConversationsUnread() {
    const { newMessageFlag } = useSocket();
    const [unread, setUnread] = useState(0);
    const [tick, setTick] = useState(0);

    // The interval belongs to the mount, not to message traffic.
    useEffect(() => {
        const timer = setInterval(() => setTick((t) => t + 1), 60000);
        return () => clearInterval(timer);
    }, []);

    // Refetch on mount, on each poll tick, and whenever a message arrives.
    useEffect(() => {
        let ignore = false;

        const load = async () => {
            try {
                const res = await api.get('/chat/conversations');
                if (!ignore) {
                    const total = (res.data?.data || []).reduce(
                        (sum, conv) => sum + (conv.unreadCount || 0),
                        0
                    );
                    setUnread(total);
                }
            } catch {
                if (!ignore) setUnread(0);
            }
        };

        load();
        return () => { ignore = true; };
    }, [tick, newMessageFlag]);

    return unread;
}
