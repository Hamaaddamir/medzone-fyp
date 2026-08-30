import DirectoryChat from '../components/DirectoryChat';

// The CEO's single directory is every branch manager beneath them.
const MANAGERS = {
  key: 'managers',
  label: 'Branch Managers',
  endpoint: '/chat/ceo-managers',
  listHeading: 'Branch Managers',
  emptyText: 'You have no branch managers yet. Add a branch to start messaging.',
};

export default function CeoMessages() {
  return <DirectoryChat title="💬 Messages" sources={[MANAGERS]} />;
}
