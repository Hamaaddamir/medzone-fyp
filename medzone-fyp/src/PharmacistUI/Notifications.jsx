import NotificationsPanel from "../components/NotificationsPanel";

// Thin wrapper over the shared panel so the pharmacist, CEO, admin, cashier and
// customer lists stay behaviourally identical.
function Notifications() {
    return <NotificationsPanel title="🔔 Notifications" />;
}

export default Notifications;
