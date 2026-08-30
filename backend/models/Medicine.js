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

const Medicine = mongoose.model('Medicine', medicineSchema);

export default Medicine;
