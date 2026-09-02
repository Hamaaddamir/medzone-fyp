import mongoose from 'mongoose';
import dotenv from 'dotenv';
import User from './models/User.js';

// Load env vars
dotenv.config();

// Connect to MongoDB
mongoose.connect(process.env.MONGO_URI)
    .then(() => console.log('MongoDB Connected'))
    .catch(err => {
        console.error('MongoDB connection error:', err);
        process.exit(1);
    });

async function createAdminUser() {
    try {
        // Refuse to seed if ANY admin already exists — this script's hardcoded
        // credential is a dev convenience, not something that should silently
        // reset/duplicate admin access on a database that's already in use.
        const existingAdmin = await User.findOne({ role: 'admin' });

        if (existingAdmin) {
            console.log('An admin user already exists — refusing to seed a new one.');
            console.log(`Existing admin email: ${existingAdmin.email}`);
            process.exit(0);
        }

        // Credentials come from the environment, never from this file. A
        // committed default meant every fresh deployment had an admin account
        // whose password was published in the repository, with no forced change
        // on first login and no password-change endpoint anywhere in the API.
        const email = process.env.ADMIN_EMAIL;
        const password = process.env.ADMIN_PASSWORD;

        if (!email || !password) {
            console.error('Set ADMIN_EMAIL and ADMIN_PASSWORD before running this script.');
            console.error('Example: ADMIN_EMAIL=you@example.com ADMIN_PASSWORD=<strong-password> node createAdmin.js');
            process.exit(1);
        }

        if (password.length < 12) {
            console.error('ADMIN_PASSWORD must be at least 12 characters.');
            process.exit(1);
        }

        await User.create({
            name: process.env.ADMIN_NAME || 'Admin',
            email,
            password,
            role: 'admin',
        });

        // The password is deliberately not echoed — the operator supplied it.
        console.log(`✅ Admin user created: ${email}`);

        process.exit(0);
    } catch (error) {
        console.error('Error creating admin user:', error);
        process.exit(1);
    }
}

createAdminUser();
