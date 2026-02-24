import { Outlet } from "react-router-dom";
import PharmacistHeader from "../components/medzone/Pharmacistheader";
import PharmacistNav from "../components/PharmacistNav";
import "./pharmacist.css";

const PharmacistLayout = () => {
    return (
        <>
            <PharmacistHeader />
            <PharmacistNav />
            <Outlet />
        </>
    );
};

export default PharmacistLayout;
