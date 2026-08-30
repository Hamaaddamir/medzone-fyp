import express from 'express';
import Notification from '../models/Notification.js';
import ExpiryNotification from '../models/ExpiryNotification.js';
import { protect } from '../middleware/auth.js';

const router = express.Router();

// All routes require authentication
router.use(protect);

// @route   GET /api/notifications
// @desc    Get all notifications for logged-in user
// @access  Private
router.get('/', async (req, res) => {
    try {
        const notifications = await Notification.find({ userId: req.user.id })
            .sort({ createdAt: -1 })
            .limit(50);

        res.json({ success: true, data: notifications });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Failed to fetch notifications',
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

export default router;
