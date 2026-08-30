import api from '../services/api';

// Tiny module-level store so PosScreen and CashierLayout share one source of truth
// for the cashier's current shift status without adding a new React context/npm package.
let state = {
  isActive: false,
  clockIn: null,
  loaded: false,
};

const listeners = new Set();

function emit() {
  listeners.forEach((fn) => fn());
}

export function getShiftState() {
  return state;
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setShift(next) {
  state = { ...state, ...next, loaded: true };
  emit();
}

// Fetch the cashier's current active shift (if any) from the backend.
export async function refreshShift() {
  try {
    const res = await api.get('/cashier/my-shifts?active=true');
    const shifts = res.data?.data || [];
    const active = shifts.find((s) => s.isActive) || null;
    state = {
      isActive: !!active,
      clockIn: active?.clockIn || null,
      loaded: true,
    };
    emit();
  } catch (error) {
    // Non-fatal: keep last known state; callers may surface the error if needed.
    state = { ...state, loaded: true };
    emit();
  }
  return state;
}