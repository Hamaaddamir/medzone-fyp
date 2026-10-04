import './ControlledDrugNotice.css';

// Controlled substances can only be bought in person (Schedule G, Drug Rules), so
// this block REPLACES every purchase action for such a medicine — no Add to Cart,
// no Buy Now, no alternative button. It informs rather than scolds: the customer
// has done nothing wrong, they just need to know the correct process.
// The server refuses these orders independently (CONTROLLED_DRUG_BLOCKED).
export default function ControlledDrugNotice({ compact = false }) {
  return (
    <div className={`cd-notice${compact ? ' cd-notice-compact' : ''}`} role="note">
      <div className="cd-notice-title">⚠️ Controlled Substance — In-Person Purchase Only</div>
      <p className="cd-notice-text">
        This medicine cannot be ordered online or delivered. Under Pakistani law (Schedule G, Drug
        Rules), controlled substances must be purchased in person at a licensed pharmacy.
      </p>
      <div className="cd-notice-lead">To purchase this medicine:</div>
      <ul className="cd-notice-list">
        <li>Visit the pharmacy in person</li>
        <li>Bring a valid prescription from a registered doctor</li>
        <li>Your CNIC will be required at the counter</li>
      </ul>
    </div>
  );
}
