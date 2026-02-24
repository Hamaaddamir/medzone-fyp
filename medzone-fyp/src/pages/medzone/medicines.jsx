import { useState, useEffect } from "react";
import { useLocation } from "react-router-dom";
import medicineService from "../../services/medicine.service";
import "./page.css";

function Medicines() {
  const location = useLocation();
  const query = location.state?.query || "";
  const [medicines, setMedicines] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const fetchMedicines = async () => {
      try {
        setLoading(true);
        const response = await medicineService.searchMedicines(query);
        setMedicines(response.data || []);
      } catch (err) {
        console.error("Error fetching medicines:", err);
        setError("Failed to load medicines. Please try again.");
      } finally {
        setLoading(false);
      }
    };

    fetchMedicines();
  }, [query]);

  return (
    <div className="page">
      <h2>Medicine Results</h2>

      {loading && <p>Loading medicines...</p>}
      {error && <p className="error">{error}</p>}

      {!loading && !error && medicines.length === 0 && <p>No medicines found.</p>}

      {!loading && !error && medicines.map(item => (
        <div className="card" key={item._id}>
          <h4>{item.name}</h4>
          <p><strong>Description:</strong> {item.description}</p>
          <p><strong>Category:</strong> {item.category}</p>
          <p><strong>Pharmacy:</strong> {item.pharmacistId?.pharmacyName || "Unknown Pharmacy"}</p>
          <p><strong>Price:</strong> Rs. {item.price}</p>
        </div>
      ))}
    </div>
  );
}

export default Medicines;
