import mongoose from 'mongoose';

const orderSchema = new mongoose.Schema({
    orderId: {
        type: String,
        unique: true,
    },
    customerId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: function () {
            return this.orderType !== 'walkin';
        },
    },
    customerName: {
        type: String,
        required: function () {
            return this.orderType !== 'walkin';
        },
    },
    pharmacistId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    },
    // Deprecated — retained only so orders created before the items/prescription
    // rework (below) continue to read correctly. New orders never populate this;
    // use the frontend's getOrderItems(order) helper to read either shape.
    medicines: [{
        medicineId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Medicine',
            required: true,
        },
        name: String,
        quantity: {
            type: Number,
            required: true,
            min: 1,
        },
        price: {
            type: Number,
            required: true,
        },
    }],
    items: [{
        medicineId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Medicine',
            required: true,
        },
        name: String,
        quantity: {
            type: Number,
            required: true,
            min: 1,
        },
        unitPrice: {
            type: Number,
            required: true,
        },
        totalPrice: {
            type: Number,
            required: true,
        },
        requiresPrescription: {
            type: Boolean,
            default: false,
        },
    }],
    prescriptionUrl: {
        type: String,
        default: '',
    },
    hasPrescription: {
        type: Boolean,
        default: false,
    },
    totalAmount: {
        type: Number,
        required: true,
        min: 0,
    },
    paymentStatus: {
        type: String,
        enum: ['Paid', 'COD', 'Pending'],
        default: 'Pending',
    },
    paymentMethod: {
        type: String,
        enum: ['online', 'cod', 'cash', 'card'],
        default: 'online',
    },
    orderType: {
        type: String,
        enum: ['online', 'walkin', 'pickup'],
        default: 'online',
    },
    soldBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
    }, // cashier who processed walk-in sale
    assignedTo: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
    }, // cashier assigned to pack online order
    branchId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
    }, // manager/pharmacist._id (the branch)
    stripeSessionId: {
        type: String,
        default: '',
    },
    paidAt: {
        type: Date,
    },
    orderStatus: {
        type: String,
        // 'ready_for_pickup' and 'picked_up' are the pickup flow's tail — they
        // replace 'Ready' → 'Dispatched' → 'Delivered' for orderType 'pickup'.
        enum: ['Pending', 'Confirmed', 'Assigned', 'Preparing', 'Ready', 'Dispatched', 'Delivered', 'Rejected', 'ready_for_pickup', 'picked_up'],
        default: 'Pending',
    },
    deliveryAddress: {
        street: String,
        city: String,
        state: String,
        zipCode: String,
    },
    // Snapshot of the pharmacy's counter address, taken at order creation for
    // pickup orders only. Stored rather than joined so a later branch rename or
    // address edit doesn't rewrite where a past order was actually collected.
    pickupAddress: {
        type: String,
        default: '',
    },
    contactNumber: String,
}, {
    timestamps: true,
});

// Generate unique order ID before saving
orderSchema.pre('save', async function (next) {
    if (!this.orderId) {
        const count = await mongoose.model('Order').countDocuments();
        this.orderId = `ORD${Date.now()}${count + 1}`;
    }
    next();
});

// Indexes for faster queries
orderSchema.index({ pharmacistId: 1 });
orderSchema.index({ customerId: 1 });
orderSchema.index({ orderStatus: 1 });

const Order = mongoose.model('Order', orderSchema);

export default Order;
