import express from 'express';
import Openrouteservice from 'openrouteservice-js';

const router = express.Router();

const Directions = new Openrouteservice.Directions({
    api_key: process.env.ORS_API_KEY
});

// POST /api/delivery/route
// Body: { start: [longitude, latitude], end: [longitude, latitude] }
router.post('/route', async (req, res) => {
    const { start, end } = req.body;

    if (!start || !end || start.length !== 2 || end.length !== 2) {
        return res.status(400).json({ error: 'Send start and end as [lon, lat] arrays' });
    }

    try {
        const response = await Directions.calculate({
            coordinates: [start, end],
            profile: 'driving-car',
            format: 'json'
        });

        const route = response.routes[0];
        res.json({
            distanceMeters: route.summary.distance,
            durationSeconds: route.summary.duration,
            durationMinutes: Math.round(route.summary.duration / 60),
            geometry: route.geometry
        });
    } catch (err) {
        console.error('ORS Error:', err);
        res.status(500).json({ error: 'Failed to calculate route', details: err.message });
    }
});

export default router;