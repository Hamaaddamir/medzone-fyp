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

        // Create admin user
        const admin = await User.create({
            name: 'Admin',
            email: 'admin@medzone.com',
            password: 'admin123',
            role: 'admin',
        });

        console.log('✅ Admin user created successfully!');
        console.log('Email: admin@medzone.com');
        console.log('Password: admin123');
        console.log('\nPlease change the password after first login!');

        process.exit(0);
    } catch (error) {
        console.error('Error creating admin user:', error);
        process.exit(1);
    }
}

createAdminUser();
