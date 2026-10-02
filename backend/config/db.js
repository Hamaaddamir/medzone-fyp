import mongoose from 'mongoose';

const connectDB = async () => {
    try {
        const conn = await mongoose.connect(process.env.MONGO_URI, {
            serverSelectionTimeoutMS: 30000,
            connectTimeoutMS: 30000,
        });
        console.log(`MongoDB Connected: ${conn.connection.host}`);
    } catch (error) {
        console.warn(`⚠️ MongoDB primary connection failed (${error.message}). Attempting fallback to local MongoDB...`);
        try {
            const localUri = 'mongodb://127.0.0.1:27017/medzone';
            const conn = await mongoose.connect(localUri);
            console.log(`✅ MongoDB Connected (Local Fallback): ${conn.connection.host}`);
        } catch (localError) {
            console.error(`❌ Local MongoDB connection failed: ${localError.message}`);
            process.exit(1);
        }
    }
};

export default connectDB;
