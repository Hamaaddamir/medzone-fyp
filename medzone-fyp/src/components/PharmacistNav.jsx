import { NavLink } from "react-router-dom";
import "./PharmacistNav.css";

function PharmacistNav() {
    return (
        <div className="pharmacist-nav-wrapper">
            <nav className="pharmacist-nav">
                <NavLink
                    to="/pharmacist/dashboard"
                    className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                >
                    Dashboard
                </NavLink>
                <NavLink
                    to="/pharmacist/medicines"
                    className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                >
                    Medicines
                </NavLink>
                <NavLink
                    to="/pharmacist/orders"
                    className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                >
                    Orders
                </NavLink>
                <NavLink
                    to="/pharmacist/billing"
                    className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                >
                    Billing
                </NavLink>
                <NavLink
                    to="/pharmacist/profile"
                    className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                >
                    Profile
                </NavLink>
                <NavLink
                    to="/pharmacist/chat"
                    className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                >
                    Chat
                </NavLink>
            </nav>
        </div>
    );
}

export default PharmacistNav;
