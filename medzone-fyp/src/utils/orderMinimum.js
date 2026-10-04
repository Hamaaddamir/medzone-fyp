// Mirrors backend/utils/riderPay.js's MIN_DELIVERY_ORDER — the two runtimes can't
// share a module, so keep them in step. The minimum is on the MEDICINE subtotal
// alone: the delivery fee is never counted toward it, and pickup has no minimum.
// The server enforces the same rule, so this only exists to say so before the
// customer submits.
export const MIN_DELIVERY_ORDER = 150;

export const MIN_ORDER_MESSAGE =
  `Minimum order of Rs ${MIN_DELIVERY_ORDER} required for delivery — delivery fee is extra`;

export const belowDeliveryMinimum = (medicineSubtotal) => Number(medicineSubtotal) < MIN_DELIVERY_ORDER;
