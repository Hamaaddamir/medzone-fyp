import mongoose from 'mongoose';

/**
 * One line on a purchase order.
 *
 * A separate collection rather than a subdocument array because a goods
 * receipt updates individual lines independently (a supplier commonly ships
 * 3 of the 5 lines on a PO), and because MedicineBatch references a specific
 * line by id to keep the cost trail traceable back to what was ordered.
 */
const purchaseOrderItemSchema = new mongoose.Schema({
    purchaseOrderId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'PurchaseOrder',
        required: true,
    },

    // Null when ordering something not yet stocked — you can raise a PO for a
    // medicine before it exists in inventory. Receiving such a line is blocked
    // until it is linked to a real Medicine (routes/purchases.js /receive):
    // creating one implicitly would mean inventing a selling price, a
    // storefront category and a prescription flag that only the manager can
    // decide, and getting any of those wrong puts wrong data in front of
    // customers.
    medicineId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Medicine',
        default: null,
    },

    // Snapshot of what was ordered, independent of the Medicine record. A
    // medicine can be renamed or deleted years later; a purchase order is a
    // financial document and has to keep reading the way it was written.
    medicineName: {
        type: String,
        required: [true, 'Item name is required'],
        trim: true,
    },
    genericName: { type: String, default: '', trim: true },

    // Counted in strips — see the receiving note in routes/purchases.js.
    quantityOrdered: {
        type: Number,
        required: [true, 'Quantity ordered is required'],
        min: [1, 'Quantity ordered must be at least 1'],
        validate: { validator: Number.isInteger, message: 'Quantity ordered must be a whole number' },
    },
    quantityReceived: {
        type: Number,
        default: 0,
        min: 0,
        validate: { validator: Number.isInteger, message: 'Quantity received must be a whole number' },
    },

    unitCost: {
        type: Number,
        required: [true, 'Unit cost is required'],
        min: [0, 'Unit cost cannot be negative'],
    },
    discountPercent: { type: Number, default: 0, min: 0, max: 100 },
    freightCost: { type: Number, default: 0, min: 0 },

    // Deliberately NOT set when the PO is raised. Suppliers routinely finalise
    // the trade discount and the freight share only on the delivery note, so
    // the true cost of a unit is not knowable until it physically arrives —
    // routes/purchases.js /receive computes it then and stamps it onto both
    // this line and the MedicineBatch it creates.
    landedCostPerUnit: { type: Number, default: null, min: 0 },

    status: {
        type: String,
        enum: ['pending', 'received', 'partial'],
        default: 'pending',
    },
}, { timestamps: true });

// Every read of a line is "all lines on this PO".
purchaseOrderItemSchema.index({ purchaseOrderId: 1 });

const PurchaseOrderItem = mongoose.model('PurchaseOrderItem', purchaseOrderItemSchema);

export default PurchaseOrderItem;
