import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useCart } from "../../context/CartContext.jsx";
import MedicineImage from "../MedicineImage";
import { getMedicineImage } from "../../utils/getMedicineImage";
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

  const flashStockWarning = (medicineId) => {
    setStockWarningId(medicineId);
    if (warningTimer.current) window.clearTimeout(warningTimer.current);
    warningTimer.current = window.setTimeout(() => setStockWarningId(null), STOCK_WARNING_MS);
  };

  const increment = (item) => {
    const max = item.stockQuantity ?? Infinity;
    if (item.quantity >= max) {
      flashStockWarning(item.medicineId);
      return;
    }
    updateQuantity(activePharmacyId, item.medicineId, item.quantity + 1);
  };

  // updateQuantity() itself removes the row once quantity drops to 0, so a
  // decrement from 1 deletes the item rather than sticking at 1.
  const decrement = (item) => {
    updateQuantity(activePharmacyId, item.medicineId, item.quantity - 1);
  };

  const handleCheckout = () => {
    onClose();
    navigate(`/checkout/${activePharmacyId}`);
  };

  const handleClearCart = () => {
    if (!activePharmacyId) return;
    if (window.confirm("Remove all items from your cart?")) {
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
                  <div className="cart-item-price">Rs. {item.price} each</div>
                  <div className="cart-item-qty-row">
                    <button
                      type="button"
                      className="cart-qty-btn"
                      onClick={() => decrement(item)}
                      aria-label={`Decrease quantity of ${item.name}`}
                    >
                      −
                    </button>
                    <span className="cart-qty-value">{item.quantity}</span>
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
                        Only {item.stockQuantity} available
                      </span>
                    )}
                  </div>
                </div>

                <div className="cart-item-right">
                  <div className="cart-item-total">Rs. {item.price * item.quantity}</div>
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
            <button type="button" className="cart-checkout-btn" onClick={handleCheckout}>
              Proceed to Checkout
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export default CartDropdown;
