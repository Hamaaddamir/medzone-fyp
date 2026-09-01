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
    // Relabelled for the reader, not the stored value: 'Dispatched' already means
    // "the rider has it and is on the road" everywhere else in the app.
    const statusLabels = {
        Dispatched: 'Out for Delivery',
    };
    const displayStatus = statusLabels[newStatus] || newStatus;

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
                    ${displayStatus}
                </div>
                <p>Thank you for shopping with MeDZone!</p>
                <p style="margin-top:24px;color:#6b7280;font-size:13px;">This is an automated email from MeDZone. Please do not reply.</p>
            </div>
        </div>
    `;

    await sendEmail(userEmail, `Order ${newStatus} — ${orderId}`, html);
};

/**
 * Send a branch manager's login credentials after their branch request is approved.
 * @param {string} managerEmail - The new branch manager's email address
 * @param {object} details - { branchName, tempPassword, loginUrl }
 */
export const sendManagerCredentials = async (managerEmail, details) => {
    const { branchName, tempPassword, loginUrl } = details;

    const html = `
        <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:auto;border:1px solid #e0e0e0;border-radius:8px;overflow:hidden;">
            <div style="background:linear-gradient(135deg,#059669,#10b981);padding:20px;text-align:center;">
                <h1 style="color:#fff;margin:0;font-size:24px;">💊 MeDZone</h1>
                <p style="color:#d1fae5;margin:4px 0 0;">Branch Manager Account Approved</p>
            </div>
            <div style="padding:24px;">
                <p>Hello,</p>
                <p>Your branch manager application for <strong>${branchName}</strong> has been approved. You can now log in to MeDZone with the credentials below:</p>
                <p><strong>Email:</strong> ${managerEmail}</p>
                <p><strong>Temporary Password:</strong> ${tempPassword}</p>
                <p style="margin:20px 0;">
                    <a href="${loginUrl}" style="background:#059669;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;font-weight:bold;">Log In</a>
                </p>
                <p style="color:#6b7280;font-size:13px;">Please log in and change your password as soon as possible.</p>
                <p style="margin-top:24px;color:#6b7280;font-size:13px;">This is an automated email from MeDZone. Please do not reply.</p>
            </div>
        </div>
    `;

    await sendEmail(managerEmail, `Branch Manager Account Approved — ${branchName}`, html);
};

// ─── Admin account-status notices ──────────────────────────────────────────

/**
 * Shared shell for the admin enforcement / resubmission emails below, so they
 * all match the MeDZone template used by the senders above.
 * @param {string} headline - Sub-title shown under the MeDZone logo
 * @param {string} accent - Header gradient (green by default, red for bans)
 * @param {string} body - Inner HTML for the message body
 */
const statusNoticeHtml = (headline, accent, body) => `
        <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:auto;border:1px solid #e0e0e0;border-radius:8px;overflow:hidden;">
            <div style="background:${accent};padding:20px;text-align:center;">
                <h1 style="color:#fff;margin:0;font-size:24px;">💊 MeDZone</h1>
                <p style="color:#f3f4f6;margin:4px 0 0;">${headline}</p>
            </div>
            <div style="padding:24px;">
                ${body}
                <p style="margin-top:24px;color:#6b7280;font-size:13px;">This is an automated email from MeDZone. Please do not reply.</p>
            </div>
        </div>
    `;

const GREEN_HEADER = 'linear-gradient(135deg,#059669,#10b981)';
const AMBER_HEADER = 'linear-gradient(135deg,#d97706,#f59e0b)';
const RED_HEADER = 'linear-gradient(135deg,#b91c1c,#ef4444)';

const reasonBlock = (reason) => `
                <p style="background:#f9fafb;border-left:4px solid #9ca3af;padding:12px 16px;margin:16px 0;color:#374151;">
                    <strong>Reason:</strong> ${reason}
                </p>`;

/**
 * Notify a pharmacy that an admin has issued a formal warning.
 * @param {string} to - Recipient email address
 * @param {object} details - { reason, severity }
 */
export const sendAccountWarning = async (to, details) => {
    const { reason, severity } = details;
    const html = statusNoticeHtml('Account Warning Issued', AMBER_HEADER, `
                <p>Hello,</p>
                <p>An administrator has issued a <strong>${severity}</strong> severity warning against your MeDZone account.</p>
                ${reasonBlock(reason)}
                <p>Please address this issue. Repeated warnings may lead to suspension of your account.</p>`);
    await sendEmail(to, 'MeDZone — Account Warning Issued', html);
};

/**
 * Notify a pharmacy that their account has been suspended.
 * @param {string} to - Recipient email address
 * @param {object} details - { reason }
 */
export const sendAccountSuspended = async (to, details) => {
    const html = statusNoticeHtml('Account Suspended', RED_HEADER, `
                <p>Hello,</p>
                <p>Your MeDZone account has been <strong>suspended</strong>. You will not be able to log in until the suspension is lifted.</p>
                ${reasonBlock(details.reason)}
                <p>If you believe this is a mistake, please contact MeDZone support.</p>`);
    await sendEmail(to, 'MeDZone — Account Suspended', html);
};

/**
 * Notify a pharmacy that their suspension has been lifted.
 * @param {string} to - Recipient email address
 */
export const sendAccountUnsuspended = async (to) => {
    const html = statusNoticeHtml('Suspension Lifted', GREEN_HEADER, `
                <p>Hello,</p>
                <p>Good news — the suspension on your MeDZone account has been <strong>lifted</strong>. You can log in and continue as usual.</p>`);
    await sendEmail(to, 'MeDZone — Account Suspension Lifted', html);
};

/**
 * Notify a pharmacy that their account has been permanently banned.
 * @param {string} to - Recipient email address
 * @param {object} details - { reason }
 */
export const sendAccountBanned = async (to, details) => {
    const html = statusNoticeHtml('Account Permanently Banned', RED_HEADER, `
                <p>Hello,</p>
                <p>Your MeDZone account has been <strong>permanently banned</strong> and can no longer be used to access the platform.</p>
                ${reasonBlock(details.reason)}
                <p>If you believe this is a mistake, please contact MeDZone support.</p>`);
    await sendEmail(to, 'MeDZone — Account Permanently Banned', html);
};

/**
 * Notify a pharmacy that their ban has been lifted.
 * @param {string} to - Recipient email address
 */
export const sendAccountUnbanned = async (to) => {
    const html = statusNoticeHtml('Ban Lifted', GREEN_HEADER, `
                <p>Hello,</p>
                <p>The ban on your MeDZone account has been <strong>lifted</strong> and you can log in again.</p>
                <p style="color:#6b7280;font-size:13px;">Note: if your account was awaiting admin approval before the ban, it remains pending approval.</p>`);
    await sendEmail(to, 'MeDZone — Account Ban Lifted', html);
};

/**
 * Alert a pharmacist that one of their medicines is near or past its expiry.
 * @param {string} to - Pharmacist's email address
 * @param {object} details - { medicineName, batchNumber, expiryDate, daysRemaining }
 */
export const sendExpiryAlert = async (to, details) => {
    const { medicineName, batchNumber, expiryDate, daysRemaining } = details;

    const expired = daysRemaining < 0;
    const prettyDate = new Date(expiryDate).toLocaleDateString('en-US', {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
    });
    const remainingText = expired
        ? `Expired ${Math.abs(daysRemaining)} day${Math.abs(daysRemaining) === 1 ? '' : 's'} ago.`
        : `${daysRemaining} day${daysRemaining === 1 ? '' : 's'} remaining.`;

    const html = statusNoticeHtml(
        expired ? 'Medicine Expired' : 'Medicine Expiry Alert',
        expired ? RED_HEADER : AMBER_HEADER,
        `
                <p>Hello,</p>
                <p>Alert: Your medicine <strong>${medicineName}</strong> (Batch: ${batchNumber || 'N/A'})
                    expires on <strong>${prettyDate}</strong>. ${remainingText}</p>
                <p>Please take action: discount, return, or remove from inventory.</p>`
    );

    await sendEmail(
        to,
        `MeDZone — ${expired ? 'Expired' : 'Expiry Alert'}: ${medicineName}`,
        html
    );
};

/**
 * Ask a pending pharmacist/CEO to re-upload their verification documents.
 * @param {string} to - Recipient email address
 * @param {object} details - { notes }
 */
export const sendResubmitRequest = async (to, details) => {
    const html = statusNoticeHtml('Document Resubmission Required', AMBER_HEADER, `
                <p>Hello,</p>
                <p>An administrator has reviewed your MeDZone application and needs you to <strong>re-upload your verification documents</strong> before it can be approved.</p>
                ${reasonBlock(details.notes || 'No additional notes provided.')}
                <p>Please log in to your dashboard — you will be prompted to upload the documents again.</p>`);
    await sendEmail(to, 'MeDZone — Document Resubmission Required', html);
};