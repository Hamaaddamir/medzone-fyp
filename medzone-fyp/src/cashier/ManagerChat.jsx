import DirectoryChat from '../components/DirectoryChat';

// A cashier only ever talks to their own branch manager, so there is exactly
// one source and therefore no selector.
const MANAGER = {
  key: 'manager',
  label: 'My Manager',
  endpoint: '/chat/team',
  listHeading: 'My Manager',
  emptyText: "You're not linked to a branch manager yet.",
};

export default function ManagerChat() {
  return <DirectoryChat title="💬 Manager Chat" sources={[MANAGER]} />;
}
