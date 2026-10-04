import './Receipt.css';

// Batch F3 — `unitsSold` is the authoritative record of what was actually
// rung up (any of a medicine's own selling levels: Strip, Box, Bottle, the
// base unit itself — not just Strip/Loose), written by every sale path
// (POS, online order, Stripe checkout) since Batch F2/F3. Preferred whenever
// present; stripQty/looseQty and the plain quantity fallback below are only
// for a line from before it existed.
const formatQtyLine = (item) => {
  const sold = Array.isArray(item.unitsSold) ? item.unitsSold.filter((u) => u?.quantity > 0) : [];
  if (sold.length > 0) {
    return sold.map((u) => `${u.quantity} ${u.unitName}${u.quantity === 1 ? '' : 's'}`).join(' + ');
  }

  // Coerced through Number() so undefined, null and "0" all reduce to 0 —
  // the schema defaults both to 0, but a line echoed straight back from an
  // older API response may carry neither key at all.
  const stripQty = Number(item.stripQty) || 0;
  const looseQty = Number(item.looseQty) || 0;
  const parts = [];
  if (stripQty > 0) parts.push(`${stripQty} Strip`);
  if (looseQty > 0) parts.push(`${looseQty} Tab`);
  if (parts.length > 0) return parts.join(' + ');

  // LEGACY FALLBACK — reached when stripQty, looseQty and unitsSold are all
  // absent, null or zero. Two real cases, both of which must print a plain
  // quantity rather than an empty line:
  //   1. An order placed before Batch A existed, whose items were written by
  //      the single-quantity storefront path and have no strip/loose split.
  //   2. A non-strip-sellable item (Medicine.sellableLoose false — one
  //      bottle/vial IS the sellable unit), which legitimately has no
  //      breakdown worth printing as "N Strip".
  const qty = Number(item.quantity) || 1;
  return `${qty} unit${qty === 1 ? '' : 's'}`;
};

/**
 * Per-unit price to print. A Batch A sale line always carries both a real
 * `quantity` (in base units) and `totalPrice`, so the blended average is
 * exact even on a mixed strip+loose line.
 *
 * A legacy line is the reason for the fallbacks: dividing by a missing
 * totalPrice yields NaN, which would print literally as "Rs NaN" — so fall
 * back to the stored per-unit figure instead, under either of the field names
 * the older order shapes used (`unitPrice` on items[], `price` on the even
 * older medicines[]).
 */
const unitPriceOf = (item) => {
  const qty = Number(item.quantity) || 0;
  const total = Number(item.totalPrice);
  if (qty > 0 && Number.isFinite(total)) return total / qty;
  return Number(item.unitPrice ?? item.price ?? 0) || 0;
};

/** Line total, recomputed from quantity x price when a legacy line has none. */
const lineTotalOf = (item) => {
  const total = Number(item.totalPrice);
  if (Number.isFinite(total)) return total;
  return (Number(item.quantity) || 0) * unitPriceOf(item);
};

const ORDER_TYPE_LABELS = {
  walkin: 'Walk-in',
  pickup: 'Pickup',
  online: 'Delivery', // the storefront's rider-delivered path
};

/**
 * Printable POS receipt, DRAP-influenced layout. Renders itself as a preview
 * modal; "Print Receipt" prints just the receipt (see Receipt.css's
 * `@media print`), everything else on the page is hidden for that pass.
 *
 * Two reserved tag slots degrade to rendering nothing when their data isn't
 * there yet — see the Rx/Controlled comments below — rather than crashing or
 * guessing. Never prints a CNIC number.
 */
function Receipt({ pharmacy, order, cashierName, amountTendered, onClose }) {
  if (!order) return null;

  const isOrderCheck = order.code === 'ORDER_READY';
  const items = order.items || [];
  const orderTypeLabel = ORDER_TYPE_LABELS[order.orderType] || 'Walk-in';

  // Prefer the server's own recorded subtotal — it is what the discount was
  // actually calculated against. Falls back to summing the lines for an order
  // written before `subtotal` existed on the schema.
  const lineSum = items.reduce((sum, i) => sum + lineTotalOf(i), 0);
  const subtotal = Number.isFinite(Number(order.subtotal)) && Number(order.subtotal) > 0
    ? Number(order.subtotal)
    : lineSum;
  // Never folded silently into the total: when a discount was applied it gets
  // its own line below, labelled with the percentage the cashier entered.
  const discount = Number(order.discountAmount) > 0 ? Number(order.discountAmount) : 0;
  const discountPercent = Number(order.discountPercent) || 0;
  const total = Number.isFinite(Number(order.totalAmount))
    ? Number(order.totalAmount)
    : subtotal - discount;

  // A credit sale collects nothing now, so there is no change to give.
  const isCash = !isOrderCheck && !order.isCreditSale && (order.paymentMethod || 'cash') === 'cash';
  const changeDue = isCash && typeof amountTendered === 'number' && amountTendered >= total
    ? amountTendered - total
    : null;

  const now = new Date();

  return (
    <div className="receipt-modal-overlay" onClick={onClose}>
      <div className="receipt-modal-content" onClick={(e) => e.stopPropagation()}>
        <div className="receipt-modal-toolbar">
          <h3>{isOrderCheck ? 'Pick Slip Preview' : 'Receipt Preview'}</h3>
          <button className="receipt-modal-close" onClick={onClose} aria-label="Close">&times;</button>
        </div>

        <div id="receipt-print" className="receipt">
          <div className="receipt-header">
            <div className="receipt-pharmacy-name">{pharmacy?.pharmacyName || 'MedZone Pharmacy'}</div>
            {pharmacy?.branchName && <div className="receipt-header-line">{pharmacy.branchName}</div>}
            {pharmacy?.address && <div className="receipt-header-line">{pharmacy.address}</div>}
            {pharmacy?.phone && <div className="receipt-header-line">Tel: {pharmacy.phone}</div>}
            {/* DRAP license — reuses User.licenseNumber, the only license field
                on the model. Optional: a manager with none set just omits this
                line rather than printing a blank. */}
            {pharmacy?.licenseNumber && <div className="receipt-header-line">DRAP License: {pharmacy.licenseNumber}</div>}
          </div>

          <div className="receipt-divider" />

          <div className="receipt-meta">
            <div>Invoice #: {order.orderIdDisplay || order.orderId}</div>
            <div>Date: {now.toLocaleDateString()} &nbsp; Time: {now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div>
            <div>Cashier: {cashierName || ''}</div>
            <div>Order Type: {orderTypeLabel}</div>
            {/* Batch E1 — a credit sale is owed by a named person, so the slip
                has to say who. Their phone is on the pharmacy's own record, not
                on a slip the customer walks out with. */}
            {order.isCreditSale && order.customerName && (
              <div>Customer: {order.customerName}</div>
            )}
          </div>

          {isOrderCheck && <div className="receipt-kind">PICK SLIP</div>}

          <div className="receipt-divider" />

          <table className="receipt-items">
            <tbody>
              {items.map((item, idx) => {
                // Rx VERIFIED: only when this specific line requires a
                // prescription AND the order has one actually linked — never
                // just because the medicine is generally prescription-only.
                // A walk-in sale's hasPrescription is always false (verified
                // on the physical paper at the counter, not digitally), so
                // this naturally never fires there — exactly as intended.
                const rxVerified = item.requiresPrescription && order.hasPrescription;
                // CONTROLLED — CNIC LOGGED: reserved for Batch D. Order never
                // carries controlledDrugLogged today, so this is always
                // false/undefined and the tag renders nothing — the hook Batch
                // D wires up without touching this file. The patient's CNIC
                // itself is never printed here, logged or not.
                const controlledLogged = item.isControlledDrug && order.controlledDrugLogged;

                return (
                  <tr key={item.medicineId || idx} className="receipt-item-row">
                    <td>
                      <div className="receipt-item-name">
                        {item.name}
                        {item.strength ? ` ${item.strength}` : ''}
                      </div>
                      {(rxVerified || controlledLogged) && (
                        <div className="receipt-item-tags">
                          {rxVerified && <span className="receipt-tag receipt-tag-rx">[Rx VERIFIED]</span>}
                          {controlledLogged && <span className="receipt-tag receipt-tag-controlled">[CONTROLLED — CNIC LOGGED]</span>}
                        </div>
                      )}
                      <div className="receipt-item-detail">
                        {formatQtyLine(item)} @ Rs {unitPriceOf(item).toFixed(2)}
                      </div>
                    </td>
                    <td className="receipt-item-total">Rs {lineTotalOf(item).toFixed(2)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {/* Part of a packed order that could not be supplied. The lines above
              are what was actually fulfilled; this is what was ordered but missing. */}
          {Array.isArray(order.shortfalls) && order.shortfalls.length > 0 && (
            <>
              <div className="receipt-divider" />
              <div className="receipt-item-detail"><strong>NOT SUPPLIED (missed sale)</strong></div>
              {order.shortfalls.map((s) => (
                <div className="receipt-item-detail" key={s.medicineId}>
                  {s.name} ×{s.quantity} — Rs {Number(s.value).toFixed(2)} removed
                </div>
              ))}
            </>
          )}

          <div className="receipt-divider" />

          <div className="receipt-totals">
            <div className="receipt-total-row">
              <span>Subtotal</span>
              <span>Rs {subtotal.toFixed(2)}</span>
            </div>
            {/* Only ever rendered when a discount was actually applied — a 0%
                sale prints Subtotal and Total with nothing between them. */}
            {discount > 0 && (
              <div className="receipt-total-row">
                <span>Discount{discountPercent > 0 ? ` (${discountPercent}%)` : ''}</span>
                <span>-Rs {discount.toFixed(2)}</span>
              </div>
            )}
            <div className="receipt-total-row receipt-grand-total">
              <span>Total</span>
              <span>Rs {total.toFixed(2)}</span>
            </div>
          </div>

          {!isOrderCheck && (
            <>
              <div className="receipt-divider" />
              <div className="receipt-payment">
                {order.isCreditSale ? (
                  <>
                    <div className="receipt-credit-label">PAYMENT: CREDIT (Udhaar)</div>
                    {/* The balance AFTER this sale — what they actually owe
                        walking out, which is the only figure worth printing. */}
                    <div className="receipt-credit-balance">
                      Outstanding Balance: Rs {Number(order.outstandingBalance || 0).toFixed(2)}
                    </div>
                    {/* Says an approval happened. Deliberately never the
                        manager's password, nor the override request id — the
                        slip is evidence of authorisation, not the token. */}
                    {order.creditOverrideUsed && (
                      <div className="receipt-credit-override">Credit limit override approved by manager</div>
                    )}
                  </>
                ) : (
                  <>
                    <div>Payment: {order.paymentMethod === 'card' ? 'Card' : 'Cash'}</div>
                    {changeDue !== null && <div>Change Due: Rs {changeDue.toFixed(2)}</div>}
                  </>
                )}
              </div>
            </>
          )}

          <div className="receipt-divider" />

          <div className="receipt-footer">
            <div>Returns accepted within 7 days with invoice.</div>
            {/* No QR code in this batch — the tracking/detail page it would
                link to doesn't exist yet, and would be meaningless for a
                walk-in sale anyway (no customer account is attached to one).
                Reserved for a future batch once a real per-order page exists. */}
            <div className="receipt-thanks">
              {isOrderCheck
                ? (order.orderType === 'pickup'
                    ? 'Checked and ready for the customer to collect.'
                    : 'Checked and ready for the manager to dispatch.')
                : `Thank you for shopping with ${pharmacy?.pharmacyName || 'MedZone'} — Powered by MedZone`}
            </div>
          </div>
        </div>

        <div className="receipt-modal-actions">
          <button className="btn-outline" onClick={onClose}>Close</button>
          <button className="btn-green" onClick={() => window.print()}>🖨️ Print Receipt</button>
        </div>
      </div>
    </div>
  );
}

export default Receipt;
