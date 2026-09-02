import mongoose from 'mongoose';

const medicineSchema = new mongoose.Schema({
    name: {
        type: String,
        required: [true, 'Medicine name is required'],
        trim: true,
    },
    price: {
        type: Number,
        required: [true, 'Price is required'],
        min: [0, 'Price cannot be negative'],
    },
    stockQuantity: {
        type: Number,
        required: [true, 'Stock quantity is required'],
        min: [0, 'Stock cannot be negative'],
        // Units on a shelf are countable. Without this a pharmacist could store
        // 4.5, and the routes only coerce with Number() — the floor and the
        // atomic $gte guard both accepted a fraction happily.
        validate: {
            validator: Number.isInteger,
            message: 'Stock must be a whole number',
        },
        default: 0,
    },
    prescriptionRequired: {
        type: Boolean,
        default: false,
    },
    category: {
        type: String,
        required: [true, 'Category is required'],
        enum: ['Pain Relief', 'Antibiotics', 'Vitamins', 'First Aid', 'Diabetes', 'Heart', 'Digestive', 'Respiratory', 'Other'],
    },
    expiryDate: {
        type: Date,
        required: [true, 'Expiry date is required'],
    },
    batchNumber: {
        type: String,
        trim: true,
    },
    image: {
        type: String,
        default: '',
    },
    description: {
        type: String,
        default: '',
    },
    isEmergency: {
        type: Boolean,
        default: false,
    },
    pharmacistId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    },
}, {
    timestamps: true,
});

// Index for faster queries
medicineSchema.index({ pharmacistId: 1 });
medicineSchema.index({ category: 1 });

// The public catalogue searches by name with an unanchored case-insensitive
// regex (routes/medicine.js /search, /compare/:name, /best-deals), which was a
// full collection scan on every anonymous request.
medicineSchema.index({ name: 1 });

// customerExpiryCutoff() filters EVERY public medicine query, so this is part of
// the same hot path rather than a reporting index.
medicineSchema.index({ expiryDate: 1 });

// The CEO dashboard's low-stock count per branch.
medicineSchema.index({ pharmacistId: 1, stockQuantity: 1 });

const Medicine = mongoose.model('Medicine', medicineSchema);

export default Medicine;
