import { useState, useEffect } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { useCart } from "../../context/CartContext";
import medicineService from "../../services/medicine.service";
import saltInfoService from "../../services/saltInfo.service";
import MedicineInfo from "../../components/medzone/MedicineInfo";
import MedicineImage from "../../components/MedicineImage";
import UnitQty from "../../components/UnitQty";
import { getMedicineImage } from "../../utils/getMedicineImage";
import { defaultQty, priceFor } from "../../utils/unitSelection";
import { sellingLevels } from "../../utils/packLevels";
import { formatExpiry, expiryTone } from "../../utils/expiry";
import "./MedicineDetail.css";
import ControlledDrugNotice from "../../components/ControlledDrugNotice";

/**
 * One medicine, for a customer deciding whether to buy it.
 *
 * The patient information comes from the MedZone salt dictionary, matched on
 * the medicine's generic name (backend/utils/saltLookup.js). When there is no
 * match the page says so plainly rather than showing a blank section — a
 * missing side-effects list must not read as "this medicine has none".
 */
function MedicineDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { isAuthenticated, user } = useAuth();
  const { addToCart } = useCart();

  const [medicine, setMedicine] = useState(null);
  const [salt, setSalt] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [qty, setQty] = useState(defaultQty());
  const [added, setAdded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setNotFound(false);
      try {
        // Independent requests; the salt lookup failing must not hide the
        // medicine itself.
        const [medRes, saltRes] = await Promise.all([
          medicineService.getMedicineById(id),
          saltInfoService.getForMedicine(id).catch(() => null),
        ]);
        if (cancelled) return;
        if (!medRes?.data) {
          setNotFound(true);
          return;
        }
        setMedicine(medRes.data);
        setQty(defaultQty(medRes.data));
        setSalt(saltRes?.data || null);
      } catch {
        if (!cancelled) setNotFound(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [id]);

  if (loading) {
    return <div className="md-page"><div className="md-state">Loading…</div></div>;
  }

  if (notFound || !medicine) {
    return (
      <div className="md-page">
        <div className="md-state">
          <p>This medicine is not available.</p>
          <Link to="/medzone/medicines" className="md-back">← Back to medicines</Link>
        </div>
      </div>
    );
  }

  const outOfStock = (medicine.stockQuantity ?? 0) === 0;
  const pharmacy = medicine.pharmacistId;
  const tone = expiryTone(medicine.expiryDate);

  const handleAdd = () => {
    if (!isAuthenticated) {
      navigate("/login");
      return;
    }
    addToCart(pharmacy?._id || pharmacy, pharmacy?.pharmacyName || "Pharmacy", medicine, qty);
    setAdded(true);
    setTimeout(() => setAdded(false), 2500);
  };

  return (
    <div className="md-page">
      <Link to="/medzone/medicines" className="md-back">← Back to medicines</Link>

      <div className="md-top">
        <div className="md-image">
          <MedicineImage src={getMedicineImage(medicine)} alt={medicine.name} />
        </div>

        <div className="md-summary">
          <h1 className="md-name">{medicine.name}</h1>
          {(salt?.saltName || medicine.genericName) && (
            <div className="md-generic">{salt?.saltName || medicine.genericName}</div>
          )}
          <div className="md-badges">
            {medicine.prescriptionRequired && <span className="badge-prescription">Rx Required</span>}
            {outOfStock && <span className="badge-low-stock">Out of Stock</span>}
            {tone && (
              <span className={`badge-expiry-${tone === "ok" ? "ok" : "soon"}`}>
                {formatExpiry(medicine.expiryDate)}
              </span>
            )}
          </div>

          <div className="md-prices">
            {sellingLevels(medicine).slice().reverse().map((l, idx) => (
              <span key={l.unitName} className={idx === 0 ? "md-price" : "md-price-loose"}>
                Rs {l.price} <small>/ {l.unitName}</small>
              </span>
            ))}
          </div>
          {pharmacy?.pharmacyName && (
            <div className="md-pharmacy">
              Sold by{" "}
              <Link to={`/medzone/pharmacies/${pharmacy._id}`}>{pharmacy.pharmacyName}</Link>
            </div>
          )}

          {/* Controlled substances are in-person only: the notice replaces the whole
              purchase action. The server refuses these orders independently. */}
          {medicine.isControlledDrug && <ControlledDrugNotice />}

          {!medicine.isControlledDrug && (!user || user.role === "user") && (
            <div className="md-buy">
              <UnitQty medicine={medicine} value={qty} onChange={setQty} disabled={outOfStock} />
              <button
                type="button"
                className="btn-add-to-order md-add"
                disabled={outOfStock}
                onClick={handleAdd}
              >
                {added ? "✓ Added to cart" : `Add to cart — Rs ${priceFor(medicine, qty)}`}
              </button>
            </div>
          )}
        </div>
      </div>

      <MedicineInfo salt={salt} description={medicine.description} />
    </div>
  );
}

export default MedicineDetail;
