import { useState, useRef, useEffect } from "react";
import { useNavigate } from "react-router-dom";

function MedicineSearch({ onSearch, collapsible = false }) {
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(false);
  const inputRef = useRef(null);
  const wrapperRef = useRef(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (expanded && inputRef.current) {
      inputRef.current.focus();
    }
  }, [expanded]);

  useEffect(() => {
    if (!collapsible || !expanded) return;
    function handleClickOutside(e) {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
        if (!query.trim()) {
          setExpanded(false);
        }
      }
    }
    function handleKeyDown(e) {
      if (e.key === "Escape") {
        setExpanded(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [collapsible, expanded, query]);

  const handleSearch = () => {
    if (!query.trim()) {
      if (collapsible && !expanded) {
        setExpanded(true);
      }
      return;
    }
    navigate("/medzone/medicines", { state: { query: query.trim() } });
    if (onSearch) onSearch();
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter") handleSearch();
  };

  if (collapsible && !expanded) {
    return (
      <div className="search-collapsible-wrap" ref={wrapperRef}>
        <button
          type="button"
          className="search-collapsed-btn"
          onClick={() => setExpanded(true)}
          aria-label="Open search"
          title="Search medicines"
        >
          <i className="bi bi-search"></i>
        </button>
      </div>
    );
  }

  return (
    <div
      className={`search-bar-wrapper ${collapsible ? "expanded-search" : ""}`}
      ref={wrapperRef}
    >
      <input
        ref={inputRef}
        type="text"
        placeholder="Search medicines..."
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={handleKeyDown}
        className="search-input"
      />
      {collapsible && query && (
        <button
          type="button"
          className="search-clear-btn"
          onClick={() => setQuery("")}
          aria-label="Clear search"
        >
          ✕
        </button>
      )}
      <button onClick={handleSearch} className="search-btn" aria-label="Search">
        <i className="bi bi-search"></i>
      </button>
      {collapsible && (
        <button
          type="button"
          className="search-close-btn"
          onClick={() => setExpanded(false)}
          aria-label="Close search"
          title="Close"
        >
          <i className="bi bi-x"></i>
        </button>
      )}
    </div>
  );
}

export default MedicineSearch;

