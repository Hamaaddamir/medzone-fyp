import { useState } from "react";
import { useNavigate } from "react-router-dom";

function MedicineSearch() {
  const [query, setQuery] = useState("");
  const navigate = useNavigate();

  const handleSearch = () => {
    if (!query.trim()) return;

    navigate("/medzone/medicines", {
      state: { query }
    });
  };

  return (
    <div>
      <input
        type="text"
        placeholder="Search medicine..."
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <button onClick={handleSearch}>Search</button>
    </div>
  );
}

export default MedicineSearch;
