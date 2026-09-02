import { useNavigate } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "../../context/AuthContext";
import MedZoneLogo from "./MedZoneLogo";
import "./header.css";

function PharmacistHeader() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [showDropdown, setShowDropdown] = useState(false);
  const dropdownRef = useRef(null);
  const togglerRef = useRef(null);

  // Close dropdown when clicking outside or pressing Escape (mirrors header.jsx).
  useEffect(() => {
    function onDocClick(e) {
      if (
        showDropdown &&
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target) &&
        togglerRef.current &&
        !togglerRef.current.contains(e.target)
      ) {
        setShowDropdown(false);
      }
    }
    function onKey(e) {
      if (e.key === "Escape") setShowDropdown(false);
    }
    document.addEventListener("click", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [showDropdown]);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <header className="pharmacist-header">
      {/* Left: Spacer/Logo if needed */}
      <div className="header-left"></div>

      {/* Center: Logo */}
      <div className="header-center">
        <div className="logo-pharmacist">
          <MedZoneLogo tone="light" size="md" />
        </div>
      </div>

      {/* Right: Profile/Logout Icon */}
      <div className="header-right">
        <div className="user-menu">
          <button
            ref={togglerRef}
            className="profile-icon-button"
            onClick={() => setShowDropdown(!showDropdown)}
            title="Profile & Logout"
          >
            <div className="profile-icon">
              {user?.name?.charAt(0).toUpperCase() || 'P'}
            </div>
          </button>
          {showDropdown && (
            <div ref={dropdownRef} className="dropdown-menu show">
              <div className="dropdown-header">
                <p className="dropdown-name">{user?.name}</p>
                <p className="dropdown-email">{user?.email}</p>
                <p className="dropdown-role">Pharmacist</p>
              </div>
              <div className="dropdown-divider"></div>
              <button className="dropdown-item" onClick={handleLogout}>
                Logout
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

export default PharmacistHeader;
