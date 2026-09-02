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
    // COD cap fields, written by RiderLayout's payments poll (GET /rider/payments's
    // `today`) rather than fetched again here — shared so RiderHome's offer popup
    // can read the same values without a second poll.
    codOwed: 0,
    capReached: false,
    isOverdue: false,
    // The delivery/return code the rider is currently entering, and the return
    // flow's own fields — lifted here (rather than RiderHome's local
    // useState) specifically so switching to Orders/Payments/Profile/Support
    // and back does not lose an in-progress entry. Cleared only when the
    // delivery reaches Delivered/Returned, or the rider clocks out.
    otp: {
        orderId: null,
        code: '',
        error: '',
        showReturn: false,
        returning: false,
        returnReason: '',
        returnCode: '',
        returnError: '',
    },
};

const DEFAULT_OTP = {
    orderId: null,
    code: '',
    error: '',
    showReturn: false,
    returning: false,
    returnReason: '',
    returnCode: '',
    returnError: '',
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

// Merges into the `otp` slice only — every other field (shift status, COD
// cap) is left untouched, same spirit as setRiderState but scoped.
export function setOtpState(next) {
    state = { ...state, otp: { ...state.otp, ...next } };
    emit();
}

// Called only when a delivery is Delivered/Returned, or the rider clocks out.
export function clearOtpState() {
    state = { ...state, otp: DEFAULT_OTP };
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
        // Spread the existing state first — a full replace here used to wipe
        // the COD-cap fields and (now) the in-progress OTP entry whenever this
        // ran after they were set.
        state = {
            ...state,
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
