import { NavLink } from "react-router-dom";
import MedicineSearch from "./medicinesearch";
import "./UserNav.css";

function UserNav() {
    return (
        <div className="user-nav-wrapper">
            <nav className="user-nav">
                <div className="nav-links">
                    <NavLink
                        to="/medzone"
                        end
                        className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                    >
                        Home
                    </NavLink>
                    <NavLink
                        to="/medzone/pharmacies"
                        className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                    >
                        Pharmacies
                    </NavLink>
                    <NavLink
                        to="/medzone/medicines"
                        className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                    >
                        Medicines
                    </NavLink>
                    <NavLink
                        to="/medzone/emergency"
                        className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                    >
                        Emergency
                    </NavLink>
                    <NavLink
                        to="/medzone/track-order"
                        className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                    >
                        Track Order
                    </NavLink>
                    <NavLink
                        to="/medzone/about"
                        className={({ isActive }) => isActive ? "nav-item active" : "nav-item"}
                    >
                        About
                    </NavLink>
                </div>
            </nav>
            <div className="nav-search">
                <MedicineSearch />
            </div>
        </div>
    );
}

export default UserNav;
