import { useState, useRef, useEffect, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { mediaUrl } from '../services/api';
import chatService from '../services/chat.service';
import { showToast } from '../utils/toastStore';
import './ChatMessageBubble.css';

// Must match DELETE_FOR_EVERYONE_WINDOW_MS in backend/routes/chat.js. The server
// is the authority — this only decides whether to offer the button, so a stale
// clock shows an option that then fails cleanly rather than deleting wrongly.
const DELETE_WINDOW_MS = 60 * 60 * 1000;
const LONG_PRESS_MS = 450;
// Roughly the tallest the menu gets (three rows + padding). Used only to decide
// whether to open it upward, so an approximation is fine.
const MENU_HEIGHT_ESTIMATE = 150;

// ─── Which bubble currently has its menu open ────────────────────────────────
// Module-level so exactly one menu is open across the whole thread: opening a
// second closes the first, without every bubble needing to know about the rest.
let openMenuId = null;
const menuListeners = new Set();

const emitMenu = () => menuListeners.forEach((fn) => fn());
const getOpenMenuId = () => openMenuId;
const subscribeMenu = (fn) => {
  menuListeners.add(fn);
  return () => menuListeners.delete(fn);
};
const setOpenMenu = (id) => {
  if (openMenuId === id) return;
  openMenuId = id;
  emitMenu();
};

const formatTime = (value) => {
  const date = new Date(value);
  if (isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
};

/**
 * One chat bubble, shared by every thread in the app.
 *
 * The action menu is click/long-press triggered, not hover: a hover menu closed
 * as soon as the pointer left the bubble to travel toward it, so the buttons
 * were effectively unclickable.
 *
 * @param {object}   message   the message document
 * @param {boolean}  isOwn     true when the logged-in user sent it
 * @param {function} onRemove  called with the id once "delete for me" succeeds,
 *                             so the parent drops it from its list
 * @param {function} onRedact  called with the id once "delete for everyone"
 *                             succeeds, so the parent swaps in the placeholder
 */
export default function ChatMessageBubble({ message, isOwn, onRemove, onRedact }) {
  const activeMenuId = useSyncExternalStore(subscribeMenu, getOpenMenuId);
  const [copied, setCopied] = useState(false);
  // Full-size view of an image message. There was no viewer at all before:
  // clicking a photo opened the Copy/Delete menu, so an image could only ever
  // be seen at its 260px thumbnail width.
  const [viewerOpen, setViewerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [flipUp, setFlipUp] = useState(false);
  const wrapRef = useRef(null);
  const longPressTimer = useRef(null);
  const copiedTimer = useRef(null);
  const suppressClick = useRef(false);

  const isDeleted = !!message.deletedForEveryone;
  const isOpen = activeMenuId === message._id && !isDeleted;

  useEffect(() => () => {
    clearTimeout(longPressTimer.current);
    clearTimeout(copiedTimer.current);
  }, []);

  // Close the menu on any click outside it, on Escape, and on scroll — the menu
  // is absolutely positioned, so letting it ride along a scrolling thread would
  // leave it detached from its message.
  useEffect(() => {
    if (!isOpen) return undefined;

    const onPointerDown = (e) => {
      if (!wrapRef.current?.contains(e.target)) setOpenMenu(null);
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    // Named so removeEventListener gets the same reference back — an inline
    // arrow here would register a listener that can never be removed.
    const onScroll = () => setOpenMenu(null);

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScroll, true);

    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!viewerOpen) return undefined;

    const onKeyDown = (e) => {
      if (e.key === 'Escape') setViewerOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);

    // The thread behind the overlay must not scroll under it.
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [viewerOpen]);

  const isImage = !isDeleted && (message.messageType === 'image' || !!message.imageUrl);
  const withinDeleteWindow =
    Date.now() - new Date(message.createdAt).getTime() < DELETE_WINDOW_MS;
  const canDeleteForEveryone = isOwn && withinDeleteWindow && !isDeleted;

  // Open upward when there isn't room below. The scrolling thread
  // (.chat-messages) is an overflow container, so it clips the menu — measure
  // against its bottom edge, not the viewport's, or the last message's menu
  // gets cut in half.
  const openMenu = () => {
    const el = wrapRef.current;
    const rect = el?.getBoundingClientRect();
    const scroller = el?.closest('.chat-messages');
    const bottomEdge = scroller ? scroller.getBoundingClientRect().bottom : window.innerHeight;
    const spaceBelow = rect ? bottomEdge - rect.bottom : Infinity;
    setFlipUp(spaceBelow < MENU_HEIGHT_ESTIMATE);
    setOpenMenu(message._id);
  };

  const toggleMenu = () => (isOpen ? setOpenMenu(null) : openMenu());

  const handleBubbleClick = () => {
    if (isDeleted) return;
    // A long-press already opened the menu; the click that follows the release
    // would immediately toggle it shut again.
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    toggleMenu();
  };

  const startLongPress = () => {
    if (isDeleted) return;
    longPressTimer.current = setTimeout(() => {
      suppressClick.current = true;
      openMenu();
    }, LONG_PRESS_MS);
  };
  const cancelLongPress = () => clearTimeout(longPressTimer.current);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message.content || '');
      setCopied(true);
      copiedTimer.current = setTimeout(() => {
        setCopied(false);
        setOpenMenu(null);
      }, 1000);
    } catch {
      // Clipboard blocked (insecure origin or denied permission) — say nothing
      // rather than throwing an error dialog over a convenience action.
      setOpenMenu(null);
    }
  };

  const handleDeleteForMe = async () => {
    setBusy(true);
    try {
      await chatService.deleteMessageForMe(message._id);
      setOpenMenu(null);
      onRemove?.(message._id);
    } catch (err) {
      showToast({ title: err?.message || 'Failed to delete message', variant: 'warning' });
      setBusy(false);
    }
  };

  const handleDeleteForEveryone = async () => {
    setBusy(true);
    try {
      await chatService.deleteMessageForEveryone(message._id);
      onRedact?.(message._id);
    } catch (err) {
      showToast({ title: err?.message || 'Failed to delete message', variant: 'warning' });
    } finally {
      setBusy(false);
      setOpenMenu(null);
    }
  };

  if (isDeleted) {
    return (
      <div className={`message-bubble ${isOwn ? 'message-sent' : 'message-received'} cmb-deleted`}>
        <span className="cmb-deleted-text">🚫 This message was deleted</span>
        <div className="message-time">{formatTime(message.createdAt)}</div>
      </div>
    );
  }

  return (
    <div
      ref={wrapRef}
      className={`message-bubble ${isOwn ? 'message-sent' : 'message-received'} cmb-wrap${isOpen ? ' cmb-open' : ''}`}
      onClick={handleBubbleClick}
      onTouchStart={startLongPress}
      onTouchEnd={cancelLongPress}
      onTouchMove={cancelLongPress}
      onContextMenu={(e) => {
        // Long-press on mobile also raises the OS context menu; suppress it so
        // ours is the only thing that appears.
        if (isOpen) e.preventDefault();
      }}
    >
      {isImage ? (
        <button
          type="button"
          className="chat-image-btn"
          aria-label="View image full size"
          onClick={(e) => {
            // Without this the click bubbles to the wrapper and opens the
            // Copy/Delete menu instead, which is what made tapping a photo
            // appear to do nothing useful.
            e.stopPropagation();
            // A long-press has already opened the menu; the click that follows
            // the release must not also open the viewer on top of it.
            if (suppressClick.current) {
              suppressClick.current = false;
              return;
            }
            setViewerOpen(true);
          }}
        >
          <img src={mediaUrl(message.imageUrl)} alt="Chat upload" className="chat-image" />
        </button>
      ) : (
        message.content
      )}

      <div className="message-time">{formatTime(message.createdAt)}</div>

      <button
        type="button"
        className="cmb-trigger"
        aria-label="Message actions"
        aria-expanded={isOpen}
        onClick={(e) => {
          e.stopPropagation();
          toggleMenu();
        }}
      >
        ⋯
      </button>

      {viewerOpen && createPortal(
        // Portalled to <body>: .chat-messages is an overflow container, so an
        // overlay rendered inside the bubble would be clipped to the thread.
        <div
          className="cmb-viewer"
          role="dialog"
          aria-modal="true"
          aria-label="Image preview"
          onClick={() => setViewerOpen(false)}
        >
          <button
            type="button"
            className="cmb-viewer-close"
            aria-label="Close image preview"
            onClick={() => setViewerOpen(false)}
          >
            ×
          </button>
          <img
            src={mediaUrl(message.imageUrl)}
            alt="Chat upload"
            className="cmb-viewer-img"
            // Clicking the picture itself should not dismiss it — only the
            // backdrop and the close button do.
            onClick={(e) => e.stopPropagation()}
          />
          <a
            className="cmb-viewer-open"
            href={mediaUrl(message.imageUrl)}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
          >
            Open in new tab
          </a>
        </div>,
        document.body
      )}

      {isOpen && (
        <div
          className={`cmb-actions ${isOwn ? 'cmb-actions-right' : 'cmb-actions-left'}${flipUp ? ' cmb-actions-up' : ''}`}
          role="menu"
          onClick={(e) => e.stopPropagation()}
        >
          {!isImage && (
            <button className="cmb-act" role="menuitem" disabled={busy} onClick={handleCopy}>
              {copied ? '✓ Copied!' : 'Copy'}
            </button>
          )}
          <button className="cmb-act" role="menuitem" disabled={busy} onClick={handleDeleteForMe}>
            Delete for Me
          </button>
          {canDeleteForEveryone && (
            <button
              className="cmb-act cmb-act-danger"
              role="menuitem"
              disabled={busy}
              onClick={handleDeleteForEveryone}
            >
              Delete for Everyone
            </button>
          )}
        </div>
      )}
    </div>
  );
}
