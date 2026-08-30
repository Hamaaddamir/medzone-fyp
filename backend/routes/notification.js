import express from 'express';
import Notification from '../models/Notification.js';
import ExpiryNotification from '../models/ExpiryNotification.js';
import { protect } from '../middleware/auth.js';
import { notifyUser } from '../utils/notify.js';

const router = express.Router();

// All routes require authentication
router.use(protect);

// @route   GET /api/notifications
// @desc    Get all notifications for logged-in user
// @access  Private
router.get('/', async (req, res) => {
    try {
        const [notifications, unreadCount] = await Promise.all([
            Notification.find({ userId: req.user.id }).sort({ createdAt: -1 }).limit(50),
            Notification.countDocuments({ userId: req.user.id, read: false }),
        ]);

        res.json({ success: true, count: notifications.length, unreadCount, data: notifications });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to fetch notifications',
            error: error.message,
        });
    }
});

// @route   POST /api/notifications
// @desc    Create a notification for the logged-in user
// @access  Private
// Scoped to req.user.id on purpose: server-side events create notifications for
// other people through utils/notify.js, which is not reachable over HTTP. If
// this accepted a userId from the body, any account could spam any other.
router.post('/', async (req, res) => {
    try {
        const { title, type, relatedId } = req.body;
        const body = req.body.body ?? req.body.message;

        if (!title || !body || !type) {
            return res.status(400).json({
                success: false,
                message: 'title, body (or message) and type are required',
            });
        }

        // Goes through notifyUser so the row is persisted AND pushed to every
        // tab the recipient has open — a created notification that never
        // reaches the client would show up in the list but raise no toast.
        const delivered = await notifyUser({
            userId: req.user.id,
            type,
            title,
            body,
            relatedId,
        });

        if (!delivered) {
            return res.status(400).json({ success: false, message: 'Failed to create notification' });
        }

        res.status(201).json({ success: true, message: 'Notification created' });
    } catch (error) {
        res.status(400).json({
            success: false,
            message: 'Failed to create notification',
            error: error.message,
        });
    }
});

// @route   GET /api/notifications/unread-count
// @desc    Get unread notification count
// @access  Private
router.get('/unread-count', async (req, res) => {
    try {
        const count = await Notification.countDocuments({
            userId: req.user.id,
            read: false,
        });

        res.json({ success: true, count });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to get unread count',
            error: error.message,
        });
    }
});

// ─── Expiry notifications ──────────────────────────────────────────────────
// Declared before the generic /:id routes below so the literal `expiry`
// segment is never captured as a notification id.

// @route   GET /api/notifications/expiry
// @desc    Unread expiry alerts for the logged-in pharmacist, soonest first
// @access  Private
router.get('/expiry', async (req, res) => {
    try {
        const notifications = await ExpiryNotification.find({
            pharmacistId: req.user.id,
            isRead: false,
        })
            .sort({ expiryDate: 1 })
            .limit(50);

        res.json({ success: true, count: notifications.length, data: notifications });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to fetch expiry notifications',
            error: error.message,
        });
    }
});

// @route   GET /api/notifications/expiry/unread-count
// @desc    Unread expiry alert count (drives the nav badge)
// @access  Private
router.get('/expiry/unread-count', async (req, res) => {
    try {
        const count = await ExpiryNotification.countDocuments({
            pharmacistId: req.user.id,
            isRead: false,
        });

        res.json({ success: true, count });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to get expiry unread count',
            error: error.message,
        });
    }
});

// @route   PUT /api/notifications/expiry/read-all
// @desc    Mark all expiry alerts as read
// @access  Private
router.put('/expiry/read-all', async (req, res) => {
    try {
        await ExpiryNotification.updateMany(
            { pharmacistId: req.user.id, isRead: false },
            { $set: { isRead: true } }
        );

        res.json({ success: true, message: 'All expiry notifications marked as read' });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to mark all expiry notifications as read',
            error: error.message,
        });
    }
});

// @route   PUT /api/notifications/expiry/:id/read
// @desc    Mark one expiry alert as read
// @access  Private
router.put('/expiry/:id/read', async (req, res) => {
    try {
        const notification = await ExpiryNotification.findOneAndUpdate(
            { _id: req.params.id, pharmacistId: req.user.id },
            { isRead: true },
            { new: true }
        );

        if (!notification) {
            return res.status(404).json({
                success: false,
                message: 'Expiry notification not found',
            });
        }

        res.json({ success: true, data: notification });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to mark expiry notification as read',
            error: error.message,
        });
    }
});

// @route   PUT /api/notifications/:id/read
// @desc    Mark a notification as read
// @access  Private
router.put('/:id/read', async (req, res) => {
    try {
        const notification = await Notification.findOneAndUpdate(
            { _id: req.params.id, userId: req.user.id },
            { read: true },
            { new: true }
        );

        if (!notification) {
            return res.status(404).json({
                success: false,
                message: 'Notification not found',
            });
        }

        res.json({ success: true, data: notification });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to mark notification as read',
            error: error.message,
        });
    }
});

// @route   PUT /api/notifications/read-all
// @desc    Mark all notifications as read
// @access  Private
router.put('/read-all', async (req, res) => {
    try {
        await Notification.updateMany(
            { userId: req.user.id, read: false },
            { $set: { read: true } }
        );

        res.json({ success: true, message: 'All notifications marked as read' });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to mark all as read',
            error: error.message,
        });
    }
});

// @route   DELETE /api/notifications/:id
// @desc    Delete one of the logged-in user's own notifications
// @access  Private
// The userId in the filter is what makes this "delete for me only" — a
// notification belongs to exactly one recipient, so there is nothing shared to
// preserve, and the filter doubles as the ownership check.
router.delete('/:id', async (req, res) => {
    try {
        const deleted = await Notification.findOneAndDelete({
            _id: req.params.id,
            userId: req.user.id,
        });

        if (!deleted) {
            return res.status(404).json({ success: false, message: 'Notification not found' });
        }

        res.json({ success: true, message: 'Notification deleted' });
    } catch (error) {
        // A malformed id is a bad request, not a server fault.
        if (error.name === 'CastError') {
            return res.status(404).json({ success: false, message: 'Notification not found' });
        }
        res.status(500).json({
            success: false,
            message: 'Failed to delete notification',
            error: error.message,
        });
    }
});

export default router;
