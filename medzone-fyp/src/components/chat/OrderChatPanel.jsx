import { useState, useEffect, useRef, useCallback } from 'react';
import chatService from '../../services/chat.service';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import ChatMessageBubble from '../ChatMessageBubble';
import '../../styles/chat.css';
import './OrderChatPanel.css';

/**
 * A single chat thread about one delivery, as a slide-up sheet.
 *
 * One component for all four surfaces — rider↔customer, rider↔manager,
 * customer↔rider, manager↔rider — the way DirectoryChat already serves both sides
 * of the CEO↔manager thread. The only differences between them are who the peer
 * is and which quick messages to offer, so both are props.
 *
 * Deliberately reuses the app's existing chat plumbing rather than a second
 * protocol: chatService for the thread and history, `socket.emit('sendMessage')`
 * for sending, ChatMessageBubble for rendering, `newMessageFlag` for receiving.
 * That means read receipts, notifications, typing, copy and delete-for-me all work
 * here for free, and the server's permission checks apply unchanged.
 *
 * @param {string}   props.orderId        the delivery this thread belongs to
 * @param {string}   props.orderIdDisplay human-readable order number, for the header
 * @param {string}   props.peerId         the other participant's user id
 * @param {string}   props.peerName       their name, for the header
 * @param {string}   props.peerLabel      what they are to the viewer, e.g. 'Manager'
 * @param {boolean}  props.closed         the delivery is over; render read-only
 * @param {Array}    props.quickMessages  [{ icon, text, onSend? }] preset buttons
 * @param {function} props.onClose        dismiss the sheet
 * @param {node}     props.children       extra content above the composer
 */
export default function OrderChatPanel({
  orderId,
  orderIdDisplay = '',
  peerId,
  peerName = 'Chat',
  peerLabel = '',
  closed = false,
  quickMessages = [],
  onClose,
  children,
}) {
  const { user } = useAuth();
  const { socket, newMessageFlag, onlineUsers } = useSocket();

  const [conversation, setConversation] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  // Older-history paging: the thread opens on the newest page.
  const [hasMore, setHasMore] = useState(false);
  const [nextBefore, setNextBefore] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);

  const endRef = useRef(null);
  // Socket handlers close over this. DirectoryChat keeps the same ref for the same
  // reason; UserChats.jsx omits it and reads stale state in its message handler.
  const convRef = useRef(null);

  useEffect(() => {
    convRef.current = conversation;
  }, [conversation]);

  const handleRemoved = (messageId) =>
    setMessages((prev) => prev.filter((m) => m._id !== messageId));

  const handleRedacted = (messageId) =>
    setMessages((prev) =>
      prev.map((m) =>
        m._id === messageId ? { ...m, deletedForEveryone: true, content: '', imageUrl: '' } : m
      )
    );

  // Open (or create) the thread for this order. Keyed on both ids so switching
  // orders inside one mounted panel reloads rather than showing the old thread.
  useEffect(() => {
    let cancelled = false;

    const open = async () => {
      setLoading(true);
      setError('');
      setMessages([]);
      setConversation(null);
      convRef.current = null;
      try {
        const res = await chatService.createConversation(peerId, orderId);
        if (cancelled) return;
        const conv = res.data;
        setConversation(conv);
        convRef.current = conv;

        const msgs = await chatService.getMessages(conv._id);
        if (cancelled) return;
        setMessages(msgs.data || []);
        setHasMore(!!msgs.hasMore);
        setNextBefore(msgs.nextBefore || null);
        await chatService.markAsRead(conv._id);
      } catch (err) {
        if (!cancelled) {
          setError(err?.message || 'Could not open this chat.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    if (orderId && peerId) open();
    return () => { cancelled = true; };
  }, [orderId, peerId]);

  // Incoming messages for THIS thread. Deduped by _id because the socket push and
  // an optimistic append can both deliver the same row.
  useEffect(() => {
    if (!newMessageFlag || !convRef.current) return;
    if (String(newMessageFlag.conversationId) !== String(convRef.current._id)) return;
    setMessages((prev) =>
      prev.some((m) => m._id === newMessageFlag._id) ? prev : [...prev, newMessageFlag]
    );
    chatService.markAsRead(convRef.current._id).catch(() => {});
  }, [newMessageFlag]);

  // Send confirmations and remote redactions come straight off the socket, as they
  // do in every other chat surface.
  useEffect(() => {
    if (!socket) return undefined;

    const onSent = (msg) => {
      if (!convRef.current || String(msg.conversationId) !== String(convRef.current._id)) return;
      setMessages((prev) => (prev.some((m) => m._id === msg._id) ? prev : [...prev, msg]));
      setSending(false);
    };
    const onDeleted = ({ messageId }) => handleRedacted(messageId);
    const onError = ({ message }) => {
      setError(message || 'That message could not be sent.');
      setSending(false);
    };

    socket.on('messageSent', onSent);
    socket.on('messageDeleted', onDeleted);
    socket.on('messageError', onError);

    return () => {
      socket.off('messageSent', onSent);
      socket.off('messageDeleted', onDeleted);
      socket.off('messageError', onError);
    };
  }, [socket]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Escape closes the sheet, matching every other overlay in the app.
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const push = useCallback((text) => {
    const body = String(text || '').trim();
    if (!body || !conversation || !socket || closed) return;
    setError('');
    setSending(true);
    socket.emit('sendMessage', {
      conversationId: conversation._id,
      receiverId: peerId,
      content: body,
    });
  }, [conversation, socket, peerId, closed]);

  const send = () => {
    if (!draft.trim()) return;
    push(draft);
    setDraft('');
  };

  const runQuick = async (quick) => {
    push(quick.text);
    // A preset may carry a side effect as well as a message — asking for the
    // customer's number, for instance. The message is still an ordinary chat row,
    // so the transcript records what was asked.
    if (quick.onSend) {
      try {
        await quick.onSend();
      } catch (err) {
        setError(err?.message || 'That request could not be sent.');
      }
    }
  };

  const peerOnline = Array.isArray(onlineUsers) && onlineUsers.includes(String(peerId));

  const loadEarlier = async () => {
    if (!conversation || !nextBefore || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await chatService.getMessages(conversation._id, { before: nextBefore });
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

  return (
    <div className="ocp-overlay" onClick={() => onClose?.()}>
      <section
        className="ocp-sheet"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={`Chat with ${peerName}`}
      >
        <header className="ocp-head">
          <div className="ocp-head-main">
            <div className="ocp-head-name">
              {peerName}
              {peerOnline && <span className="ocp-online" title="Online" />}
            </div>
            <div className="ocp-head-sub">
              {peerLabel && <span className="ocp-tag">{peerLabel}</span>}
              {orderIdDisplay && <span>Order #{orderIdDisplay}</span>}
            </div>
          </div>
          <button type="button" className="ocp-close" onClick={() => onClose?.()} aria-label="Close chat">
            ✕
          </button>
        </header>

        {error && <div className="ocp-error">{error}</div>}

        <div className="chat-messages ocp-body">
          {hasMore && !loading && (
            <button
              type="button"
              className="chat-load-earlier"
              onClick={loadEarlier}
              disabled={loadingMore}
            >
              {loadingMore ? 'Loading…' : 'Load earlier messages'}
            </button>
          )}
          {loading ? (
            <div className="ocp-note">Opening chat…</div>
          ) : messages.length === 0 ? (
            <div className="ocp-note">
              {closed
                ? 'No messages were sent during this delivery.'
                : 'No messages yet — say hello 👋'}
            </div>
          ) : (
            messages.map((m) => (
              <ChatMessageBubble
                key={m._id}
                message={m}
                isOwn={m.sender?._id === user?._id || m.sender === user?._id}
                onRemove={handleRemoved}
                onRedact={handleRedacted}
              />
            ))
          )}
          <div ref={endRef} />
        </div>

        {children}

        {closed ? (
          <div className="ocp-closed">
            <i className="bi bi-lock-fill" /> This delivery is complete, so the chat is
            read-only. Everything said is kept for the record.
          </div>
        ) : (
          <>
            {quickMessages.length > 0 && (
              <div className="ocp-quick">
                {quickMessages.map((q) => (
                  <button
                    key={q.text}
                    type="button"
                    className="ocp-quick-btn"
                    disabled={!conversation || sending}
                    onClick={() => runQuick(q)}
                  >
                    {q.icon} {q.label || q.text}
                  </button>
                ))}
              </div>
            )}

            <div className="ocp-composer">
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && send()}
                placeholder="Type a message…"
                aria-label="Message"
                disabled={!conversation}
              />
              <button type="button" onClick={send} disabled={!draft.trim() || !conversation}>
                Send
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
