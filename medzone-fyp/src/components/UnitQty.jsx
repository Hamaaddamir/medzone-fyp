import { sellingLevels, findLevel, formatStock } from '../utils/packLevels';
import './UnitQty.css';

/**
 * Batch F3 — the storefront's unit picker, replacing StripLooseQty.jsx now
 * that a customer buys in whichever of a medicine's own selling levels they
 * want (Strip, Box, Bottle, the base unit itself...), not a fixed strip/loose
 * pair. Mirrors the POS cart's own unit dropdown (PosScreen.jsx) so the same
 * medicine offers the same choices whether it's bought at the counter or
 * online — built from utils/packLevels.js, the exact function the cashier's
 * cart already calls, never a second version of the same logic.
 *
 * Shown for EVERY medicine. There is no longer a flag deciding whether a
 * customer may buy a single tablet — a medicine with only one selling level
 * (a syrup, a bottle-only medicine, or Suprax — see packLevels.js's fallback)
 * simply offers one option in the dropdown.
 *
 * value / onChange carry `{ unitName, quantity }`. The caller converts to
 * base units or a price with the helpers in utils/unitSelection.js.
 */
function UnitQty({ medicine, value, onChange, disabled = false, compact = false }) {
  const levels = sellingLevels(medicine);
  const unitName = value?.unitName || levels[levels.length - 1]?.unitName;
  const quantity = value?.quantity || 0;
  const level = findLevel(medicine, unitName) || levels[levels.length - 1];

  const stockInBase = medicine?.stockInBase ?? medicine?.stockQuantity ?? 0;
  // How many of THIS unit are actually on the shelf, floored — a customer
  // buying a Box cannot be offered more boxes than the shelf can make whole.
  const maxQty = level ? Math.floor(stockInBase / level.factorFromBase) : 0;

  const set = (patch) => {
    if (disabled) return;
    const next = { unitName, quantity, ...patch };
    // Switching unit re-caps the quantity against the NEW unit's own factor —
    // 40 loose tablets is fine, 40 boxes of the same medicine rarely is.
    const nextLevel = findLevel(medicine, next.unitName) || level;
    const cap = nextLevel ? Math.floor(stockInBase / nextLevel.factorFromBase) : 0;
    onChange({
      unitName: next.unitName,
      quantity: Math.max(1, Math.min(next.quantity, Math.max(1, cap))),
    });
  };

  return (
    <div className={`unitqty${compact ? ' unitqty-compact' : ''}`}>
      <select
        className="unitqty-select"
        value={unitName}
        disabled={disabled || levels.length <= 1}
        onChange={(e) => set({ unitName: e.target.value })}
        aria-label="Unit"
      >
        {levels.map((l) => (
          <option key={l.unitName} value={l.unitName}>{l.unitName}</option>
        ))}
      </select>

      <div className="unitqty-stepper">
        <button
          type="button"
          className="qty-btn"
          disabled={disabled || quantity <= 1}
          onClick={() => set({ quantity: quantity - 1 })}
          aria-label="One fewer"
        >
          −
        </button>
        <span className="qty-display">{quantity}</span>
        <button
          type="button"
          className="qty-btn"
          disabled={disabled || quantity >= maxQty}
          onClick={() => set({ quantity: quantity + 1 })}
          aria-label="One more"
        >
          +
        </button>
      </div>

      <span className="unitqty-price">Rs {level?.price ?? 0}</span>

      {/* Same adaptive phrasing the POS grid shows a cashier — "5 Boxes
          available", never a raw base-unit count. */}
      <div className="unitqty-stock">
        {maxQty > 0 ? `${formatStock(stockInBase, levels)} available` : 'Out of stock'}
      </div>
    </div>
  );
}

export default UnitQty;
