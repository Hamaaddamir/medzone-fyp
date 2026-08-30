import { useSocket } from '../context/SocketContext';
import './UnreadBadge.css';

// Red unread pill for a nav item. Reads the live count straight from the socket
// context so every layout stays in step without threading props through.
//
// Counts above 99 render as "99+" — an unbounded number stretches the nav item
// and the exact figure stops being useful past that point.
export default function UnreadBadge({ count, className = 'unread-badge' }) {
  const { unreadNotifCount } = useSocket();
  const value = count ?? unreadNotifCount ?? 0;

  if (!value || value <= 0) return null;

  return (
    <span className={className} aria-live="polite" aria-label={`${value} unread`}>
      {value > 99 ? '99+' : value}
    </span>
  );
}
