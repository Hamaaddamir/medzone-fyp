import { useState, useEffect, useRef, useCallback } from 'react';
import api from '../services/api';
import chatService from '../services/chat.service';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import ChatMessageBubble from './ChatMessageBubble';
import '../styles/chat.css';
import './DirectoryChat.css';

// A two-pane chat (contact list + thread) driven by a directory endpoint that
// says who the current user may talk to. Used by both sides of the CEO ↔ branch
// manager thread; the only difference between them is which people the endpoint
// returns, so one component serves both.
//
// Everything below the directory — conversations, messages, sending, unread,
// delete/copy — is the app's existing chat plumbing, unchanged.

const initials = (name = '') =>
  name.split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || '?';

const formatWhen = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (isNaN(date.getTime())) return '';
  const today = new Date();
  if (date.toDateString() === today.toDateString()) {
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
};

const groupByDate = (messages) => {
  const out = [];
  let lastKey = null;
  messages.forEach((m) => {
    const d = new Date(m.createdAt);
    const key = isNaN(d.getTime()) ? '' : d.toDateString();
    if (key && key !== lastKey) {
      const today = new Date().toDateString();
      out.push({ type: 'date', date: key === today ? 'Today' : new Date(key).toLocaleDateString() });
      lastKey = key;
    }
    out.push({ type: 'msg', data: m });
  });
  return out;
};

/**
 * @param {object}   props
 * @param {string}   props.title
 * @param {Array}    props.sources  one entry per directory this tab can show:
 *   `{ key, label, endpoint, listHeading, emptyText }`. With a single source the
 *   selector is omitted entirely, so a manager with no CEO above them sees a
 *   plain cashier list rather than a one-option toggle.
 */

// Smallest interval between `typing` frames for one draft.
const TYPING_THROTTLE_MS = 3000;

/**
 * Stable identity for a directory row.
 *
 * A row is a CONVERSATION, not a person: /chat/rider-threads returns one entry
 * per order while setting `_id` to the rider's user id, so the same rider appears
 * twice for two deliveries. Falling back to `_id` keeps the plain directories
 * (team, ceo-managers) working, where a person has at most one thread and no
 * conversation exists until the first message.
 */
const rowKey = (person) => {
  if (!person) return null;
  return String(person.conversationId || person._id);
};

export default function DirectoryChat({ title, sources }) {
  const [activeKey, setActiveKey] = useState(sources[0].key);
  const source = sources.find((s) => s.key === activeKey) || sources[0];
  const { endpoint: directoryEndpoint, listHeading, emptyText } = source;

  const { user } = useAuth();
  const { socket, newMessageFlag, onlineUsers } = useSocket();

  const [people, setPeople] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activePerson, setActivePerson] = useState(null);
  const [activeConv, setActiveConv] = useState(null);
  const [messages, setMessages] = useState([]);
  const [msgLoading, setMsgLoading] = useState(false);
  // Older-history paging: the thread opens on the newest page.
  const [hasMore, setHasMore] = useState(false);
  const [nextBefore, setNextBefore] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [draft, setDraft] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [paneOpen, setPaneOpen] = useState(false);

  const endRef = useRef(null);
  const typingTimer = useRef(null);
  const lastTypingSent = useRef(0);
  const activeConvRef = useRef(null);

  // Socket handlers close over this, so keep a ref in step with the state.
  useEffect(() => {
    activeConvRef.current = activeConv;
  }, [activeConv]);

  // Switching directory must drop the open thread — otherwise the CEO's thread
  // would stay on screen above a list of cashiers.
  const selectSource = (key) => {
    if (key === activeKey) return;
    setActiveKey(key);
    setActivePerson(null);
    setActiveConv(null);
    activeConvRef.current = null;
    setMessages([]);
    setPaneOpen(false);
    setLoading(true);
  };

  const loadDirectory = useCallback(async () => {
    try {
      const res = await api.get(directoryEndpoint);
      setPeople(res.data?.data || []);
      setError('');
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load contacts.');
    } finally {
      setLoading(false);
    }
  }, [directoryEndpoint]);

  useEffect(() => {
    loadDirectory();
  }, [loadDirectory]);

  // A message arriving anywhere refreshes the list (previews + unread dots).
  useEffect(() => {
    if (!newMessageFlag) return;
    const msg = newMessageFlag;
    if (activeConvRef.current && msg.conversationId === activeConvRef.current._id) {
      setMessages((prev) => (prev.some((m) => m._id === msg._id) ? prev : [...prev, msg]));
      chatService.markAsRead(activeConvRef.current._id).catch(() => {});
    }
    loadDirectory();
  }, [newMessageFlag, loadDirectory]);

  const handleRemoved = (messageId) =>
    setMessages((prev) => prev.filter((m) => m._id !== messageId));

  const handleRedacted = (messageId) =>
    setMessages((prev) =>
      prev.map((m) =>
        m._id === messageId ? { ...m, deletedForEveryone: true, content: '', imageUrl: '' } : m
      )
    );

  // Sent-confirmation, typing indicator and remote redaction all reuse the
  // existing socket events — no CEO-specific event is needed.
  useEffect(() => {
    if (!socket) return undefined;

    const onSent = (msg) => {
      if (activeConvRef.current && msg.conversationId === activeConvRef.current._id) {
        setMessages((prev) => (prev.some((m) => m._id === msg._id) ? prev : [...prev, msg]));
      }
      loadDirectory();
    };
    const onTyping = ({ conversationId }) => {
      if (activeConvRef.current && conversationId === activeConvRef.current._id) setIsTyping(true);
    };
    const onStopTyping = ({ conversationId }) => {
      if (activeConvRef.current && conversationId === activeConvRef.current._id) setIsTyping(false);
    };
    const onDeleted = ({ messageId }) => handleRedacted(messageId);
    const onSendError = ({ message }) => setError(message || 'That message could not be sent.');

    socket.on('messageSent', onSent);
    socket.on('userTyping', onTyping);
    socket.on('userStopTyping', onStopTyping);
    socket.on('messageDeleted', onDeleted);
    socket.on('messageError', onSendError);

    return () => {
      socket.off('messageSent', onSent);
      socket.off('userTyping', onTyping);
      socket.off('userStopTyping', onStopTyping);
      socket.off('messageDeleted', onDeleted);
      socket.off('messageError', onSendError);
    };
  }, [socket, loadDirectory]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isTyping]);

  const openThread = async (person) => {
    setActivePerson(person);
    setPaneOpen(true);
    setMsgLoading(true);
    setIsTyping(false);
    setMessages([]);
    try {
      // A directory row that already names its conversation (e.g. an
      // order-scoped rider thread) is opened directly by that id, skipping
      // the create-or-get POST — which re-runs canConverse() and would 403
      // on a delivery that has since ended, even though the thread's history
      // is still perfectly readable.
      let conv;
      if (person.conversationId) {
        conv = { _id: person.conversationId, closedAt: person.closed ? new Date() : null };
      } else {
        const convRes = await chatService.createConversation(person._id, person.orderId);
        conv = convRes.data;
      }
      setActiveConv(conv);
      activeConvRef.current = conv;

      const msgRes = await chatService.getMessages(conv._id);
      setMessages(msgRes.data || []);
      setHasMore(!!msgRes.hasMore);
      setNextBefore(msgRes.nextBefore || null);

      await chatService.markAsRead(conv._id);
      // Clear this person's dot straight away rather than waiting for a refetch.
      setPeople((prev) =>
        prev.map((p) => (rowKey(p) === rowKey(person) ? { ...p, unreadCount: 0 } : p))
      );
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Failed to open the conversation.');
    } finally {
      setMsgLoading(false);
    }
  };

  const loadEarlier = async () => {
    if (!activeConv || !nextBefore || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await chatService.getMessages(activeConv._id, { before: nextBefore });
      const older = res.data || [];
      // Prepend, skipping anything already held — a page boundary can overlap
      // if a message was retracted between requests.
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m._id));
        return [...older.filter((m) => !seen.has(m._id)), ...prev];
      });
      setHasMore(!!res.hasMore);
      setNextBefore(res.nextBefore || null);
    } catch {
      // Leave the button in place so the reader can retry.
    } finally {
      setLoadingMore(false);
    }
  };

  const closed = !!activeConv?.closedAt;

  const send = () => {
    const text = draft.trim();
    if (!text || !activeConv || !socket || !activePerson || closed) return;

    socket.emit('sendMessage', {
      conversationId: activeConv._id,
      receiverId: activePerson._id,
      content: text,
    });
    setDraft('');
    socket.emit('stopTyping', { conversationId: activeConv._id, receiverId: activePerson._id });
  };

  const onDraftChange = (e) => {
    setDraft(e.target.value);
    if (!activeConv || !socket || !activePerson) return;
    // Leading-edge throttle. This fired on EVERY keystroke, and the server ran a
    // conversation lookup per event, so a 200-character message was 200 frames
    // and 200 queries. The 2s timer below only ever debounced stopTyping.
    const now = Date.now();
    if (now - lastTypingSent.current > TYPING_THROTTLE_MS) {
      lastTypingSent.current = now;
      socket.emit('typing', { conversationId: activeConv._id, receiverId: activePerson._id });
    }
    clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => {
      lastTypingSent.current = 0;
      socket.emit('stopTyping', { conversationId: activeConv._id, receiverId: activePerson._id });
    }, 2000);
  };

  const isOnline = (id) => Array.isArray(onlineUsers) && onlineUsers.includes(String(id));

  return (
    <div className="dc-page">
      <h2 className="dc-title">{title}</h2>

      {sources.length > 1 && (
        <div className="dc-scope" role="tablist" aria-label="Conversation group">
          {sources.map((sc) => (
            <button
              key={sc.key}
              role="tab"
              aria-selected={sc.key === activeKey}
              className={`dc-scope-btn${sc.key === activeKey ? ' active' : ''}`}
              onClick={() => selectSource(sc.key)}
            >
              {sc.label}
            </button>
          ))}
        </div>
      )}

      {error && <div className="dc-error">{error}</div>}

      <div className={`dc-shell${paneOpen ? ' pane-open' : ''}`}>
        {/* ── Contact list ── */}
        <aside className="dc-list">
          <div className="dc-list-head">{listHeading}</div>

          {loading ? (
            <div className="dc-list-body">
              {[1, 2, 3].map((i) => (
                <div className="dc-person" key={i}>
                  <div className="dc-skel dc-skel-avatar" />
                  <div style={{ flex: 1 }}>
                    <div className="dc-skel" style={{ width: '60%', height: '13px', marginBottom: '7px' }} />
                    <div className="dc-skel" style={{ width: '40%', height: '11px' }} />
                  </div>
                </div>
              ))}
            </div>
          ) : people.length === 0 ? (
            <div className="dc-empty-list">{emptyText}</div>
          ) : (
            <div className="dc-list-body">
              {people.map((p) => (
                // Keyed on the conversation, not the person. /chat/rider-threads
                // returns one row PER ORDER but sets _id to the rider's user id,
                // so a rider with two deliveries produced two rows sharing a key:
                // React warned about the duplicate, and both rows highlighted as
                // active whenever either was opened.
                <button
                  key={rowKey(p)}
                  className={`dc-person${rowKey(activePerson) === rowKey(p) ? ' active' : ''}`}
                  onClick={() => openThread(p)}
                >
                  <span className="dc-avatar">
                    {initials(p.name)}
                    {isOnline(p._id) && <span className="dc-online" />}
                  </span>
                  <span className="dc-person-main">
                    <span className="dc-person-top">
                      <span className="dc-person-name">{p.name}</span>
                      <span className="dc-person-when">{formatWhen(p.lastMessageAt)}</span>
                    </span>
                    {p.branchName && <span className="dc-person-branch">{p.branchName}</span>}
                    <span className="dc-person-preview">
                      {p.lastMessage || 'No messages yet'}
                    </span>
                  </span>
                  {p.unreadCount > 0 && <span className="dc-unread">{p.unreadCount}</span>}
                </button>
              ))}
            </div>
          )}
        </aside>

        {/* ── Thread ── */}
        <section className="dc-thread">
          {!activePerson ? (
            <div className="dc-placeholder">
              <div className="dc-placeholder-icon">💬</div>
              <div className="dc-placeholder-title">Select a conversation</div>
              <div className="dc-placeholder-text">
                Pick someone on the left to start messaging.
              </div>
            </div>
          ) : (
            <>
              <header className="dc-thread-head">
                <button className="dc-back" onClick={() => setPaneOpen(false)} aria-label="Back">
                  ←
                </button>
                <span className="dc-avatar sm">{initials(activePerson.name)}</span>
                <span>
                  <span className="dc-thread-name">{activePerson.name}</span>
                  {activePerson.branchName && (
                    <span className="dc-thread-sub">{activePerson.branchName}</span>
                  )}
                </span>
              </header>

              <div className="chat-messages dc-messages">
                {hasMore && !msgLoading && (
                  <button
                    type="button"
                    className="chat-load-earlier"
                    onClick={loadEarlier}
                    disabled={loadingMore}
                  >
                    {loadingMore ? 'Loading…' : 'Load earlier messages'}
                  </button>
                )}
                {msgLoading ? (
                  <div className="dc-thread-loading">Loading messages…</div>
                ) : messages.length === 0 ? (
                  <div className="dc-thread-loading">
                    No messages yet — say hello 👋
                  </div>
                ) : (
                  groupByDate(messages).map((item, idx) =>
                    item.type === 'date' ? (
                      <div key={`d-${idx}`} className="date-separator">
                        <span>{item.date}</span>
                      </div>
                    ) : (
                      <ChatMessageBubble
                        key={item.data._id}
                        message={item.data}
                        isOwn={
                          item.data.sender?._id === user?._id || item.data.sender === user?._id
                        }
                        onRemove={handleRemoved}
                        onRedact={handleRedacted}
                      />
                    )
                  )
                )}
                {isTyping && (
                  <div className="typing-indicator">
                    <div className="typing-dot" />
                    <div className="typing-dot" />
                    <div className="typing-dot" />
                  </div>
                )}
                <div ref={endRef} />
              </div>

              {closed ? (
                <div className="dc-closed">
                  <i className="bi bi-lock-fill" /> This delivery is complete, so the chat is
                  read-only. Everything said is kept for the record.
                </div>
              ) : (
                <div className="dc-composer">
                  <input
                    value={draft}
                    onChange={onDraftChange}
                    onKeyDown={(e) => e.key === 'Enter' && send()}
                    placeholder="Type a message…"
                    aria-label="Message"
                  />
                  <button onClick={send} disabled={!draft.trim()}>
                    Send
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
