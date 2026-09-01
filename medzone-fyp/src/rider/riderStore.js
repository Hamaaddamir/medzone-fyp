import api from '../services/api';

// Module-level store shared by RiderLayout, RiderHome and RiderPayments, so the
// shift/duty state has exactly one source of truth without adding a new context.
// Mirrors cashier/shiftStore.js — including the invariant that every update
// assigns a NEW object, because useSyncExternalStore detects change by reference.
let state = {
    isActive: false,        // is a shift open
    clockIn: null,
    riderStatus: 'offline', // offline | online | on-delivery
    loaded: false,
};

const listeners = new Set();

function emit() {
    listeners.forEach((fn) => fn());
}

export function getRiderState() {
    return state;
}

export function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function setRiderState(next) {
    state = { ...state, ...next, loaded: true };
    emit();
}

/** Pull the rider's shift and duty status from the backend. */
export async function refreshRiderState() {
    try {
        const [shiftRes, meRes] = await Promise.all([
            api.get('/rider/my-shifts?active=true'),
            api.get('/rider/me'),
        ]);
        const active = (shiftRes.data?.data || []).find((s) => s.isActive) || null;
        state = {
            isActive: !!active,
            clockIn: active?.shiftStart || null,
            riderStatus: meRes.data?.data?.riderStatus || 'offline',
            loaded: true,
        };
        emit();
    } catch {
        // Non-fatal: keep the last known state so a dropped request does not make
        // the header claim the rider is offline mid-shift.
        state = { ...state, loaded: true };
        emit();
    }
    return state;
}
