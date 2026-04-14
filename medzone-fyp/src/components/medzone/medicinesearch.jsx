import { useState } from "react";
import { useNavigate } from "react-router-dom";

function MedicineSearch() {
  const [query, setQuery] = useState("");
  const navigate = useNavigate();

  const handleSearch = () => {
    if (!query.trim()) return;
    navigate("/medzone/medicines", { state: { query } });
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter") handleSearch();
  };

  return (
    <div className="search-bar-wrapper">
      <input
        type="text"
        placeholder="Search medicines..."
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={handleKeyDown}
        className="search-input"
      />
      <button onClick={handleSearch} className="search-btn" aria-label="Search">
        🔍
      </button>
    </div>
  );
}

export default MedicineSearch;
