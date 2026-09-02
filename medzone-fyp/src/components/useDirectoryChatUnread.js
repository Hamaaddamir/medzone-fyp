import { useState, useEffect } from 'react';
import api from '../services/api';
import { useSocket } from '../context/SocketContext';

// Stable reference so a disabled hook never churns its consumers' renders.
const EMPTY = { unread: 0, count: 0 };

/**
 * Directory summary for an org-chart chat tab.
 *
 * Returns `{ unread, count }`:
 *   - `unread` drives the nav badge
 *   - `count`  is how many people the current user may actually talk to, so a
 *              nav can hide the tab entirely rather than offering a link to an
 *              empty screen
 *
 * The 60s interval only bumps `tick`; it does not own the fetch. Keeping it in
 * the same effect as `newMessageFlag` meant every inbound message tore down and
 * rebuilt the timer and fired an extra immediate refetch.
 *
 * Pass `enabled: false` to skip the request altogether — used where the caller
 * already knows the thread cannot apply (an independent pharmacy has no CEO),
 * so no doomed 403 is fired on every mount.
 */
export default function useDirectoryChatUnread(endpoint = '/chat/ceo-managers', enabled = true) {
    const { newMessageFlag } = useSocket();
    const [summary, setSummary] = useState({ unread: 0, count: 0 });
    const [tick, setTick] = useState(0);

    // The interval belongs to the mount, not to message traffic.
    useEffect(() => {
        if (!enabled) return undefined;
        const timer = setInterval(() => setTick((t) => t + 1), 60000);
        return () => clearInterval(timer);
    }, [enabled]);

    useEffect(() => {
        // Nothing to fetch — the derived return below reports an empty summary,
        // so there is no state to reset here.
        if (!enabled) return undefined;

        let ignore = false;

        const load = async () => {
            try {
                const res = await api.get(endpoint);
                if (!ignore) {
                    setSummary({
                        unread: res.data?.totalUnread || 0,
                        count: res.data?.count ?? (res.data?.data?.length || 0),
                    });
                }
            } catch {
                // 403 (thread doesn't apply to this role), offline, or logged
                // out — report nothing to talk to so the tab stays hidden.
                if (!ignore) setSummary({ unread: 0, count: 0 });
            }
        };

        load();
        return () => { ignore = true; };
    }, [endpoint, enabled, tick, newMessageFlag]);

    return enabled ? summary : EMPTY;
}
