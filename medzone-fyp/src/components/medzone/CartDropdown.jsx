import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useCart } from "../../context/CartContext.jsx";
import MedicineImage from "../MedicineImage";
import { getMedicineImage } from "../../utils/getMedicineImage";
import { confirmAction } from "../../utils/confirmStore";
import useControlledCart from "../../utils/useControlledCart";
import ControlledDrugNotice from "../ControlledDrugNotice";
import "./CartDropdown.css";

const STOCK_WARNING_MS = 2000;

/**
 * The cart panel rendered from the header's cart icon. Renders itself only —
 * the caller (header.jsx) owns the show/hide state and the outside-click ref,
 * so this stays a plain content component.
 */
function CartDropdown({ onClose }) {
  const navigate = useNavigate();
  const { activePharmacyId, activeCart, updateQuantity, removeFromCart, clearCart, getCartTotal } = useCart();
  // medicineId currently showing the "only X available" tooltip, if any.
  const [stockWarningId, setStockWarningId] = useState(null);
  const warningTimer = useRef(null);

  const items = activeCart?.items || [];
  const isEmpty = items.length === 0;
  // Controlled substances cannot be bought online; any in the cart (e.g. added
  // before the pharmacy flagged the medicine) are shown as such and block
  // checkout until removed.
  const controlledIds = useControlledCart(items);
  const hasControlled = controlledIds.size > 0;

  const flashStockWarning = (medicineId) => {
    setStockWarningId(medicineId);
    if (warningTimer.current) window.clearTimeout(warningTimer.current);
    warningTimer.current = window.setTimeout(() => setStockWarningId(null), STOCK_WARNING_MS);
  };

  // Batch F3 — a cart line now holds { unitName, unitQuantity } (Strip, Box,
  // the base unit...), with `quantity` kept alongside as the derived BASE-unit
  // total. The stepper moves unitQuantity by one of whichever unit the line
  // is currently in; CartContext.updateQuantity re-derives quantity and caps
  // it against stockInBase in that same unit's terms.
  const increment = (item) => {
    const level = (item.packLevels || []).find((l) => l.unitName === item.unitName);
    const maxUnitQty = level ? Math.floor((item.stockInBase ?? Infinity) / level.factorFromBase) : Infinity;
    if ((item.unitQuantity || 0) >= maxUnitQty) {
      flashStockWarning(item.medicineId);
      return;
    }
    updateQuantity(activePharmacyId, item.medicineId, { unitName: item.unitName, quantity: (item.unitQuantity || 0) + 1 });
  };

  // updateQuantity() itself removes the row once quantity drops to 0, so a
  // decrement from 1 deletes the item rather than sticking at 1.
  const decrement = (item) => {
    updateQuantity(activePharmacyId, item.medicineId, { unitName: item.unitName, quantity: (item.unitQuantity || 0) - 1 });
  };

  const handleCheckout = () => {
    if (hasControlled) return;
    onClose();
    navigate(`/checkout/${activePharmacyId}`);
  };

  const handleClearCart = async () => {
    if (!activePharmacyId) return;
    const confirmed = await confirmAction({
      title: "Clear your cart?",
      message: "Remove all items from your cart?",
      confirmText: "Clear Cart",
      danger: true,
    });
    if (confirmed) {
      clearCart(activePharmacyId);
    }
  };

  const handleBrowsePharmacies = () => {
    onClose();
    navigate("/medzone/pharmacies");
  };

  return (
    <div className="cart-panel" onClick={(e) => e.stopPropagation()}>
      <div className="cart-panel-header">
        <span className="cart-panel-title">{activeCart ? activeCart.pharmacyName : "Your Cart"}</span>
        {!isEmpty && (
          <button type="button" className="cart-clear-btn" onClick={handleClearCart}>
            Clear Cart
          </button>
        )}
      </div>

      {isEmpty ? (
        <div className="cart-empty-state">
          <span className="cart-empty-icon" role="img" aria-label="Empty cart">🛒</span>
          <p className="cart-empty-title">Your cart is empty</p>
          <p className="cart-empty-text">Browse our pharmacies to find the medicines you need.</p>
          <button type="button" className="cart-browse-btn" onClick={handleBrowsePharmacies}>
            Browse Pharmacies
          </button>
        </div>
      ) : (
        <>
          <div className="cart-items-list">
            {items.map((item) => (
              <div key={item.medicineId} className="cart-item-row">
                <div className="cart-item-thumb">
                  <MedicineImage
                    src={getMedicineImage(item)}
                    alt={item.name}
                    className="cart-item-img"
                    placeholderClassName="cart-item-placeholder"
                  />
                </div>

                <div className="cart-item-info">
                  <div className="cart-item-name">{item.name}</div>
                  <div className="cart-item-price">
                    Rs. {(item.packLevels || []).find((l) => l.unitName === item.unitName)?.price ?? 0} / {item.unitName}
                  </div>
                  {controlledIds.has(item.medicineId) ? (
                    // No quantity controls: this line can only be removed.
                    <ControlledDrugNotice compact />
                  ) : (
                    <div className="cart-item-qty-row">
                      <button
                        type="button"
                        className="cart-qty-btn"
                        onClick={() => decrement(item)}
                        aria-label={`Decrease quantity of ${item.name}`}
                      >
                        −
                      </button>
                      <span className="cart-qty-value">{item.unitQuantity}</span>
                      <button
                        type="button"
                        className="cart-qty-btn"
                        onClick={() => increment(item)}
                        aria-label={`Increase quantity of ${item.name}`}
                      >
                        +
                      </button>
                      {stockWarningId === item.medicineId && (
                        <span className="cart-stock-tooltip" role="alert">
                          Only {Math.floor((item.stockInBase ?? 0) / ((item.packLevels || []).find((l) => l.unitName === item.unitName)?.factorFromBase || 1))} available
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="cart-item-right">
                  <div className="cart-item-total">
                    Rs. {((item.packLevels || []).find((l) => l.unitName === item.unitName)?.price || 0) * (item.unitQuantity || 0)}
                  </div>
                  <button
                    type="button"
                    className="cart-remove-btn"
                    onClick={() => removeFromCart(activePharmacyId, item.medicineId)}
                    aria-label={`Remove ${item.name} from cart`}
                  >
                    ✕
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="cart-panel-footer">
            <div className="cart-total-row">
              <span>Total</span>
              <span className="cart-total-amount">Rs. {getCartTotal(activePharmacyId)}</span>
            </div>
            {hasControlled && (
              <p className="cart-controlled-blocked" role="alert">
                Remove controlled substances from your cart to proceed. These must be purchased in person.
              </p>
            )}
            <button
              type="button"
              className="cart-checkout-btn"
              onClick={handleCheckout}
              disabled={hasControlled}
            >
              Proceed to Checkout
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export default CartDropdown;
