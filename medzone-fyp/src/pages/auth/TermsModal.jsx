import './TermsModal.css';

function TermsModal({ onClose }) {
  return (
    <div className="terms-overlay" onClick={onClose}>
      <div className="terms-modal" onClick={(e) => e.stopPropagation()}>
        <div className="terms-header">
          <div className="terms-header-icon">📜</div>
          <h2>Terms & Conditions</h2>
          <p className="terms-subtitle">MeDZone Pharmacist Registration Agreement</p>
          <button className="terms-close-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div className="terms-body">
          <p className="terms-intro">
            By registering as a pharmacist on <strong>MeDZone</strong>, you agree to the following
            terms and conditions. Please read them carefully before proceeding.
          </p>

          <div className="terms-section">
            <h3>1. Eligibility & Verification</h3>
            <ul>
              <li>You must hold a valid and current pharmacy license issued by the relevant authority in Pakistan.</li>
              <li>Your CNIC (Computerised National Identity Card) number must be accurate and match your official records.</li>
              <li>MeDZone reserves the right to verify all submitted credentials and reject applications that do not meet the requirements.</li>
              <li>Any false or misleading information provided during registration may result in immediate account termination.</li>
            </ul>
          </div>

          <div className="terms-section">
            <h3>2. Platform Usage</h3>
            <ul>
              <li>You agree to list only genuine, legally approved medicines on the platform.</li>
              <li>All medicine prices, stock quantities, and descriptions must be accurate and kept up to date.</li>
              <li>Prescription-only medicines must be clearly marked as requiring a prescription (Rx).</li>
              <li>You are responsible for managing your pharmacy's inventory and order fulfilment in a timely manner.</li>
            </ul>
          </div>

          <div className="terms-section">
            <h3>3. Orders & Delivery</h3>
            <ul>
              <li>You must process and dispatch accepted orders within the timeframe agreed with the customer.</li>
              <li>MeDZone acts as an intermediary platform; fulfilment responsibility lies with the registered pharmacist.</li>
              <li>You must provide accurate contact details and pharmacy address to facilitate smooth order delivery.</li>
              <li>Failure to fulfil orders without valid reason may result in account suspension.</li>
            </ul>
          </div>

          <div className="terms-section">
            <h3>4. Privacy & Data</h3>
            <ul>
              <li>Your personal information (CNIC, address, license number) will be stored securely and used only for verification and platform operations.</li>
              <li>Customer data obtained through the platform must not be used for any purpose outside of order fulfilment.</li>
              <li>MeDZone complies with applicable data protection regulations in Pakistan.</li>
            </ul>
          </div>

          <div className="terms-section">
            <h3>5. Subscriptions & Payments</h3>
            <ul>
              <li>Pharmacist accounts may require an active subscription to list medicines and receive orders.</li>
              <li>Subscription fees are non-refundable unless otherwise stated.</li>
              <li>MeDZone may update subscription plans and pricing with reasonable advance notice.</li>
            </ul>
          </div>

          <div className="terms-section">
            <h3>6. Account Suspension & Termination</h3>
            <ul>
              <li>MeDZone reserves the right to suspend or terminate accounts found to be in violation of these terms.</li>
              <li>You may deactivate your account at any time by contacting MeDZone support.</li>
              <li>Upon termination, all active listings will be removed from the platform.</li>
            </ul>
          </div>

          <div className="terms-section">
            <h3>7. Amendments</h3>
            <p>
              MeDZone may update these Terms & Conditions from time to time. Continued use of the platform
              following any changes constitutes your acceptance of the revised terms.
            </p>
          </div>

          <p className="terms-footer-note">
            Last updated: April 2026 &nbsp;|&nbsp; For queries, contact <strong>support@medzone.pk</strong>
          </p>
        </div>

        <div className="terms-footer">
          <button className="terms-accept-btn" onClick={onClose}>
            I Understand
          </button>
        </div>
      </div>
    </div>
  );
}

export default TermsModal;
