import DirectoryChat from '../components/DirectoryChat';
import { useAuth } from '../context/AuthContext';

const CASHIERS = {
  key: 'cashiers',
  label: '👥 Chat with Cashiers',
  endpoint: '/chat/team',
  listHeading: 'My Cashiers',
  emptyText: 'No cashiers on this branch yet. Add one from the Team page to start messaging.',
};

const CEO = {
  key: 'ceo',
  label: '🏢 Chat with CEO',
  endpoint: '/chat/ceo-managers',
  listHeading: 'Head Office',
  emptyText: 'No CEO is linked to this branch.',
};

export default function TeamChat() {
  const { user } = useAuth();
  // Only a branch manager (one with a CEO above them) gets the second option;
  // an independent pharmacy sees a plain cashier list with no selector at all.
  const sources = user?.parentId ? [CASHIERS, CEO] : [CASHIERS];

  return <DirectoryChat title="💬 Team Chat" sources={sources} />;
}
