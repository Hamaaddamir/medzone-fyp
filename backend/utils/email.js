import nodemailer from 'nodemailer';
import dotenv from 'dotenv';

dotenv.config();

/**
 * Create a reusable nodemailer transporter from environment variables.
 */
const createTransporter = () => {
    return nodemailer.createTransport({
        host: process.env.SMTP_HOST || 'smtp.gmail.com',
        port: Number(process.env.SMTP_PORT) || 587,
        secure: false, // true for 465, false for other ports (587)
        auth: {
            user: process.env.SMTP_USER || '',
            pass: process.env.SMTP_PASS || '',
        },
    });
};

/**
 * Generic reusable email sender.
 * @param {string} to - Recipient email address
 * @param {string} subject - Email subject
 * @param {string} html - HTML body of the email
 */
export const sendEmail = async (to, subject, html) => {
    try {
        const transporter = createTransporter();
        const info = await transporter.sendMail({
            from: `"MeDZone" <${process.env.SMTP_USER || 'your_email@gmail.com'}>`,
            to,
            subject,
            html,
        });
        console.log(`📧 Email sent to ${to} — subject: "${subject}" (messageId: ${info.messageId})`);
    } catch (error) {
        console.log(`📧 Email sending attempted to ${to} — subject: "${subject}"`);
        console.log(`📧 Email error (non-fatal): ${error.message}`);
    }
};

/**
 * Send an order confirmation email when a new order is placed.
 * @param {string} userEmail - Customer's email address
 * @param {object} orderDetails - The created order document
 */
export const sendOrderConfirmation = async (userEmail, orderDetails) => {
    const medicineRows = (orderDetails.medicines || [])
        .map(
            (m) => `
            <tr>
                <td style="padding:8px;border:1px solid #ddd;">${m.name || 'N/A'}</td>
                <td style="padding:8px;border:1px solid #ddd;text-align:center;">${m.quantity}</td>
                <td style="padding:8px;border:1px solid #ddd;text-align:right;">Rs. ${m.price}</td>
                <td style="padding:8px;border:1px solid #ddd;text-align:right;">Rs. ${(m.price * m.quantity).toFixed(2)}</td>
            </tr>`
        )
        .join('');

    const address = orderDetails.deliveryAddress
        ? `${orderDetails.deliveryAddress.street || ''}, ${orderDetails.deliveryAddress.city || ''}, ${orderDetails.deliveryAddress.state || ''} ${orderDetails.deliveryAddress.zipCode || ''}`.trim().replace(/,\s*,/g, ',').replace(/^,|,$/g, '')
        : 'N/A';

    const html = `
        <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:auto;border:1px solid #e0e0e0;border-radius:8px;overflow:hidden;">
            <div style="background:linear-gradient(135deg,#059669,#10b981);padding:20px;text-align:center;">
                <h1 style="color:#fff;margin:0;font-size:24px;">💊 MeDZone</h1>
                <p style="color:#d1fae5;margin:4px 0 0;">Order Confirmation</p>
            </div>
            <div style="padding:24px;">
                <p>Dear Customer,</p>
                <p>Thank you for your order! Your order has been placed successfully. Here are the details:</p>
                <p><strong>Order ID:</strong> ${orderDetails.orderId || orderDetails._id}</p>
                <p><strong>Payment Status:</strong> ${orderDetails.paymentStatus || 'Pending'}</p>
                <p><strong>Total Amount:</strong> Rs. ${orderDetails.totalAmount}</p>
                <table style="width:100%;border-collapse:collapse;margin:16px 0;">
                    <thead>
                        <tr style="background:#f9fafb;">
                            <th style="padding:8px;border:1px solid #ddd;text-align:left;">Medicine</th>
                            <th style="padding:8px;border:1px solid #ddd;">Qty</th>
                            <th style="padding:8px;border:1px solid #ddd;text-align:right;">Price</th>
                            <th style="padding:8px;border:1px solid #ddd;text-align:right;">Subtotal</th>
                        </tr>
                    </thead>
                    <tbody>${medicineRows}</tbody>
                </table>
                <p><strong>Delivery Address:</strong> ${address}</p>
                <p style="margin-top:24px;color:#6b7280;font-size:13px;">This is an automated email from MeDZone. Please do not reply.</p>
            </div>
        </div>
    `;

    await sendEmail(userEmail, `Order Confirmation — ${orderDetails.orderId || orderDetails._id}`, html);
};

/**
 * Send an order status update email when the order status changes.
 * @param {string} userEmail - Customer's email address
 * @param {string} orderId - The order's public order ID
 * @param {string} newStatus - The new order status
 */
export const sendOrderStatusUpdate = async (userEmail, orderId, newStatus) => {
    const statusColors = {
        Pending: '#f59e0b',
        Confirmed: '#059669',
        Dispatched: '#3b82f6',
        Delivered: '#10b981',
        Rejected: '#ef4444',
    };

    const html = `
        <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:auto;border:1px solid #e0e0e0;border-radius:8px;overflow:hidden;">
            <div style="background:linear-gradient(135deg,#059669,#10b981);padding:20px;text-align:center;">
                <h1 style="color:#fff;margin:0;font-size:24px;">💊 MeDZone</h1>
                <p style="color:#d1fae5;margin:4px 0 0;">Order Status Update</p>
            </div>
            <div style="padding:24px;text-align:center;">
                <p>Dear Customer,</p>
                <p>Your order <strong>${orderId}</strong> has been updated.</p>
                <div style="display:inline-block;background:${statusColors[newStatus] || '#6b7280'};color:#fff;padding:10px 24px;border-radius:20px;font-size:18px;font-weight:bold;margin:16px 0;">
                    ${newStatus}
                </div>
                <p>Thank you for shopping with MeDZone!</p>
                <p style="margin-top:24px;color:#6b7280;font-size:13px;">This is an automated email from MeDZone. Please do not reply.</p>
            </div>
        </div>
    `;

    await sendEmail(userEmail, `Order ${newStatus} — ${orderId}`, html);
};