import mongoose from 'mongoose';
import dotenv from 'dotenv';
dotenv.config();
const { default: User } = await import('./models/User.js');
const { default: Medicine } = await import('./models/Medicine.js');
await mongoose.connect(process.env.MONGO_URI);
const email = 'b1ui.test@example.com';
await User.deleteOne({ email });
const future = new Date(Date.now() + 365 * 864e5);
const u = await User.create({
  name: 'B1 UI Manager', email, password: 'TestPass123!', role: 'pharmacist', isApproved: true,
  pharmacyName: 'B1 UI Pharmacy', licenseNumber: 'DRAP-UI-1', cnic: '12345-6789012-1',
  address: '9 UI Road, Lahore', phone: '03001112222',
  isSubscribed: true, subscriptionStatus: 'active', subscriptionExpiry: future,
});
const m = await Medicine.create({
  name: 'B1 UI Panadol', price: 100, stockQuantity: 0, category: 'Pain Relief',
  expiryDate: new Date('2030-01-01'), pharmacistId: u._id,
  unitsPerStrip: 10, stockInStrips: 0, stockLoose: 0, stripPrice: 450,
});
console.log(JSON.stringify({ userId: String(u._id), medId: String(m._id), email }));
await mongoose.disconnect();
