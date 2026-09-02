import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import DirectoryChat from '../components/DirectoryChat';
import OrderChatPanel from '../components/chat/OrderChatPanel';
import PharmacistCustomerChat from '../PharmacistUI/chat';
import useDirectoryChatUnread from '../components/useDirectoryChatUnread';
import useConversationsUnread from '../components/useConversationsUnread';
import useRiderChatUnread from '../rider/useRiderChatUnread';
import riderService from '../services/rider.service';
import './ChatPage.css';

// `active.pharmacistId`/`active.customerId` arrive as bare ids from the rider
// endpoints — same helper RiderHome.jsx uses for the same reason.
const idOf = (ref) => (ref && typeof ref === 'object' ? ref._id : ref);

function ChatCard({ icon, label, unread, disabled, note, onClick }) {
    return (
        <button
            type="button"
            className="chat-card"
            disabled={disabled}
            onClick={onClick}
            aria-label={label}
        >
            {unread > 0 && <span className="chat-card-badge">{unread > 99 ? '99+' : unread}</span>}
            <span className="chat-card-icon">{icon}</span>
            <span className="chat-card-label">{label}</span>
            {note && <span className="chat-card-note">{note}</span>}
        </button>
    );
}

// One directory-style category (Rider/Cashier/CEO/Manager/Admin) — a full
// swap of the grid for DirectoryChat's own list+thread view, with a way back.
function DirectoryDetail({ title, source, onBack }) {
    return (
        <div className="chat-detail">
            <button type="button" className="chat-back" onClick={onBack}>
                ← Back to Chat
            </button>
            <DirectoryChat title={title} sources={[source]} />
        </div>
    );
}

function PharmacistChatCards({ user }) {
    const isBranchManager = !!user?.parentId;
    const customerUnread = useConversationsUnread();
    const riderChat = useDirectoryChatUnread('/chat/rider-threads');
    const cashierChat = useDirectoryChatUnread('/chat/team');
    const ceoChat = useDirectoryChatUnread('/chat/ceo-managers', isBranchManager);

    const [active, setActive] = useState(null);

    if (active === 'customer') {
        return (
            <div className="chat-detail">
                <button type="button" className="chat-back" onClick={() => setActive(null)}>
                    ← Back to Chat
                </button>
                <PharmacistCustomerChat title="Customers" roleFilter="user" />
            </div>
        );
    }
    if (active === 'rider') {
        return (
            <DirectoryDetail
                title="Rider Messages"
                onBack={() => setActive(null)}
                source={{
                    key: 'riders',
                    label: 'Riders',
                    endpoint: '/chat/rider-threads',
                    listHeading: 'Riders',
                    emptyText: 'No rider conversations yet — one appears here as soon as a rider messages you about a live delivery.',
                }}
            />
        );
    }
    if (active === 'cashier') {
        return (
            <DirectoryDetail
                title="Cashier Messages"
                onBack={() => setActive(null)}
                source={{
                    key: 'team',
                    label: 'Cashiers',
                    endpoint: '/chat/team',
                    listHeading: 'Your cashiers',
                    emptyText: 'No cashiers on your team yet.',
                }}
            />
        );
    }
    if (active === 'ceo') {
        return (
            <DirectoryDetail
                title="CEO Messages"
                onBack={() => setActive(null)}
                source={{
                    key: 'ceo-managers',
                    label: 'CEO',
                    endpoint: '/chat/ceo-managers',
                    listHeading: 'Your CEO',
                    emptyText: 'No conversation yet.',
                }}
            />
        );
    }

    return (
        <div className="chat-card-grid">
            <ChatCard icon="👤" label="Customer" unread={customerUnread} onClick={() => setActive('customer')} />
            <ChatCard icon="🛵" label="Rider" unread={riderChat.unread} onClick={() => setActive('rider')} />
            <ChatCard icon="🏪" label="Cashier" unread={cashierChat.unread} onClick={() => setActive('cashier')} />
            {isBranchManager && (
                <ChatCard icon="🏢" label="CEO" unread={ceoChat.unread} onClick={() => setActive('ceo')} />
            )}
        </div>
    );
}

function CashierChatCards() {
    const managerChat = useDirectoryChatUnread('/chat/team');
    const [active, setActive] = useState(null);

    if (active === 'manager') {
        return (
            <DirectoryDetail
                title="Manager"
                onBack={() => setActive(null)}
                source={{
                    key: 'team',
                    label: 'Manager',
                    endpoint: '/chat/team',
                    listHeading: 'Your manager',
                    emptyText: 'No branch manager assigned yet.',
                }}
            />
        );
    }

    return (
        <div className="chat-card-grid">
            <ChatCard icon="🏬" label="Manager" unread={managerChat.unread} onClick={() => setActive('manager')} />
        </div>
    );
}

function CeoChatCards() {
    const managerChat = useDirectoryChatUnread('/chat/ceo-managers');
    const [active, setActive] = useState(null);

    if (active === 'managers') {
        return (
            <DirectoryDetail
                title="Managers"
                onBack={() => setActive(null)}
                source={{
                    key: 'ceo-managers',
                    label: 'Managers',
                    endpoint: '/chat/ceo-managers',
                    listHeading: 'Branch managers',
                    emptyText: 'No branch managers yet.',
                }}
            />
        );
    }

    return (
        <div className="chat-card-grid">
            <ChatCard icon="🏢" label="Managers" unread={managerChat.unread} onClick={() => setActive('managers')} />
        </div>
    );
}

function RiderChatCards() {
    const { orderUpdateFlag } = useSocket();
    const [activeOrder, setActiveOrder] = useState(null);
    const [loaded, setLoaded] = useState(false);
    const [open, setOpen] = useState(null); // 'manager' | 'customer' | 'admin' | null
    const unread = useRiderChatUnread();

    useEffect(() => {
        let cancelled = false;
        riderService.getDeliveries({ scope: 'active' })
            .then((res) => {
                if (!cancelled) setActiveOrder((res?.data || [])[0] || null);
            })
            .catch(() => { /* no active delivery — the cards below stay disabled */ })
            .finally(() => { if (!cancelled) setLoaded(true); });
        return () => { cancelled = true; };
    }, [orderUpdateFlag]);

    const hasActive = !!activeOrder;
    const disabledNote = 'Available during an active delivery';

    if (open === 'admin') {
        return (
            <DirectoryDetail
                title="Support"
                onBack={() => setOpen(null)}
                source={{
                    key: 'admin',
                    label: 'Admin',
                    endpoint: '/chat/rider-contacts',
                    listHeading: 'MedZone admin team',
                    emptyText: 'No admin conversation yet — use Support to report an issue.',
                }}
            />
        );
    }

    return (
        <>
            <div className="chat-card-grid">
                <ChatCard
                    icon="🏬"
                    label="Manager"
                    unread={unread.manager}
                    disabled={!hasActive}
                    note={!hasActive && loaded ? disabledNote : ''}
                    onClick={() => setOpen('manager')}
                />
                <ChatCard
                    icon="👤"
                    label="Customer"
                    unread={unread.customer}
                    disabled={!hasActive}
                    note={!hasActive && loaded ? disabledNote : ''}
                    onClick={() => setOpen('customer')}
                />
                <ChatCard icon="🛟" label="Support" unread={0} onClick={() => setOpen('admin')} />
            </div>

            {open === 'manager' && hasActive && (
                <OrderChatPanel
                    orderId={activeOrder._id}
                    orderIdDisplay={activeOrder.orderId}
                    peerId={idOf(activeOrder.pharmacistId)}
                    peerName="Pharmacy"
                    peerLabel="Manager"
                    onClose={() => setOpen(null)}
                />
            )}
            {open === 'customer' && hasActive && (
                <OrderChatPanel
                    orderId={activeOrder._id}
                    orderIdDisplay={activeOrder.orderId}
                    peerId={idOf(activeOrder.customerId)}
                    peerName={activeOrder.customerName}
                    peerLabel="Customer"
                    onClose={() => setOpen(null)}
                />
            )}
        </>
    );
}

// One unified "Chat" tab for every staff role, replacing the scattered
// Team Chat / Messages / Manager Chat tabs. Each role sees a small card grid;
// clicking a card reuses the app's existing chat UI (DirectoryChat,
// OrderChatPanel, the pharmacist's direct-conversation inbox) — nothing here
// re-implements messaging, only how each role reaches it.
export default function ChatPage() {
    const { user } = useAuth();

    return (
        <div className="chat-page-shell">
            <h2 className="chat-page-title">Chat</h2>
            {user?.role === 'pharmacist' && <PharmacistChatCards user={user} />}
            {user?.role === 'cashier' && <CashierChatCards />}
            {user?.role === 'ceo' && <CeoChatCards />}
            {user?.role === 'rider' && <RiderChatCards />}
        </div>
    );
}
