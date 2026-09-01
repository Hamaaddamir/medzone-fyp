import DirectoryChat from '../components/DirectoryChat';
import './rider.css';

// The rider's contacts: the admin team, plus the customer of any delivery they
// are currently holding. The backend decides who appears (GET /chat/rider-contacts),
// scoped identically to what POST /chat/conversations will allow — so the list can
// never offer a thread that then gets refused.
const RIDER_CONTACTS = {
    key: 'contacts',
    label: 'My contacts',
    endpoint: '/chat/rider-contacts',
    listHeading: 'Admin & current customer',
    emptyText: 'No one to message right now. A customer appears here while you are on their delivery.',
};

export default function RiderChat() {
    return <DirectoryChat title="Messages" sources={[RIDER_CONTACTS]} />;
}
