/**
 * Conversation-list previews, resolved per reader.
 *
 * The preview used to be a denormalised string on Conversation, written on every
 * send and never unwritten. Neither delete handler touched it, so a message
 * retracted with "delete for everyone" showed the placeholder inside the thread
 * while the conversation list on BOTH sides kept rendering the original text —
 * indefinitely. The retraction was defeated by the very screen the user returns
 * to. "Delete for me" was worse than unfixed: it is per-user, and one shared
 * scalar cannot represent two different views of the same row.
 *
 * Resolving from the referenced message at read time fixes both, and costs one
 * populate on a list that already runs a countDocuments per row.
 */

/** What a retracted message reads as, everywhere it is shown. */
export const DELETED_PREVIEW = 'This message was deleted';

/** Longest preview stored or returned. Matches the old substring(0, 100). */
const PREVIEW_LENGTH = 100;

/**
 * The preview text for one conversation, as seen by one specific user.
 *
 * @param {object} conversation  A Conversation document or plain object.
 * @param {object|null} message  The populated `lastMessageId`, if any.
 * @param {string} userId        The reader — decides `deletedForMe`.
 * @returns {string}
 */
export const previewFor = (conversation, message, userId) => {
    // Legacy rows written before lastMessageId existed. Their stored string is
    // the only thing available, and it predates any delete this can honour.
    if (!message) return conversation?.lastMessage || '';

    if (message.deletedForEveryone) return DELETED_PREVIEW;

    // Hidden for this reader only; the counterparty still sees it.
    const hiddenForReader = (message.deletedForMe || []).some(
        (id) => id?.toString() === String(userId)
    );
    if (hiddenForReader) return '';

    if (message.messageType === 'image' || message.imageUrl) return 'Image';
    return (message.content || '').slice(0, PREVIEW_LENGTH);
};

/**
 * The fields `previewFor` needs. Used as the populate projection so a list query
 * pulls the message body without dragging in everything else on the row.
 */
export const PREVIEW_FIELDS = 'content imageUrl messageType deletedForEveryone deletedForMe createdAt';

/**
 * The two writes that keep a conversation's preview current, as one object.
 *
 * Every send site sets both the reference and the fallback string together —
 * they drifted apart when they were written separately.
 */
export const previewUpdate = (message) => ({
    lastMessage: message.imageUrl ? 'Image' : (message.content || '').slice(0, PREVIEW_LENGTH),
    lastMessageId: message._id,
    lastMessageAt: message.createdAt || new Date(),
});
