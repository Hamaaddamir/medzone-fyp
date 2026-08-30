import express from 'express';
import Openrouteservice from 'openrouteservice-js';
import { authRateLimit } from '../middleware/rateLimit.js';

const router = express.Router();

const createDirections = () => new Openrouteservice.Directions({
    api_key: process.env.ORS_API_KEY,
    timeout: 15000
});

// This route is intentionally public (used by guests browsing the pharmacy
// directory/map, none of which are logged in) so it can't require `protect`
// without breaking that feature. Rate-limited instead, since the real risk is
// unauthenticated abuse of the paid OpenRouteService API, not data exposure.
const routeRateLimit = authRateLimit({ windowMs: 15 * 60 * 1000, max: 30 });

// POST /api/delivery/route
// Body: { start: [longitude, latitude], end: [longitude, latitude] }
router.post('/route', routeRateLimit, async (req, res) => {
    const { start, end } = req.body;

    if (!start || !end || start.length !== 2 || end.length !== 2) {
        return res.status(400).json({ error: 'Send start and end as [longitude, latitude] arrays' });
    }

    const coordinates = [...start, ...end];
    if (!coordinates.every((value) => Number.isFinite(Number(value)))) {
        return res.status(400).json({ error: 'Coordinates must be valid numbers' });
    }

    try {
        const response = await createDirections().calculate({
            coordinates: [start, end],
            profile: 'driving-car',
            format: 'json'
        });

        const route = response.routes[0];
        res.json({
            distanceMeters: route.summary.distance,
            durationSeconds: route.summary.duration,
            durationMinutes: Math.round(route.summary.duration / 60),
            geometry: route.geometry,
        });
    } catch (err) {
        console.error('Route calculation failed:', err.message);
        res.status(502).json({ error: 'Unable to calculate a route right now' });
    }
});

export default router;
