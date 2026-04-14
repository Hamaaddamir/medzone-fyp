import { Link, useNavigate } from "react-router-dom";
import { useState } from "react";
import { useAuth } from "../../context/AuthContext";
import "./header.css";

function PharmacistHeader() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [showDropdown, setShowDropdown] = useState(false);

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
        <div className="logo-pharmacist">MeDZone</div>
      </div>

      {/* Right: Profile/Logout Icon */}
      <div className="header-right">
        <div className="user-menu">
          <button
            className="profile-icon-button"
            onClick={() => setShowDropdown(!showDropdown)}
            title="Profile & Logout"
          >
            <div className="profile-icon">
              {user?.name?.charAt(0).toUpperCase() || 'P'}
            </div>
          </button>
          {showDropdown && (
            <div className="dropdown-menu show">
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
