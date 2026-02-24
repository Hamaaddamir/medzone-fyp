import { Outlet } from "react-router-dom";
import Header from "../../components/medzone/header";
import UserNav from "../../components/medzone/UserNav";
// Import main layout CSS if needed, or rely on global styles

const UserLayout = () => {
    return (
        <>
            <Header />
            <UserNav />
            <Outlet />
        </>
    );
};

export default UserLayout;
