# MedZone

MedZone is a full-stack pharmacy platform that connects customers, pharmacists, cashiers, administrators, and CEO/branch-management roles. It combines online medicine ordering with a pharmacy management system (PMS) and an in-store point of sale (POS) workflow.

## What’s New

### Pharmacy Management System (PMS)

- Pharmacist dashboard for inventory, medicines, orders, billing, notifications, and subscription management.
- Employee and cashier management, including account activation, password reset, and role-based access.
- Multi-branch workflow with branch requests and CEO oversight.
- Inventory controls for stock, batches, medicine expiry dates, low-stock visibility, and automated expiry alerts.
- Order assignment and status workflow between pharmacists and cashiers, with real-time notifications.

### Point of Sale (POS)

- Dedicated cashier workspace with secure role-based access.
- Clock-in and clock-out shifts before processing sales.
- Medicine search, cart management, quantity controls, stock validation, and cash sale creation.
- Printable sale receipts and cashier sales/order history.
- Preparation and ready-status handling for orders assigned to a cashier.

### Inventory, Procurement, and Profitability

- Batch-level inventory with purchase costs, expiry data, quantity tracking, and sale-time cost snapshots.
- Supplier records, purchase orders, goods receiving, and stock-adjustment workflows.
- Master medicine catalogue search with category mapping and pharmacy-specific medicine creation.
- POS support for loose and strip quantities, discounts, missed-sale logging, and printable receipts.
- Profit dashboards, trend reporting, branch comparisons, and inventory analytics for pharmacy management.

### Customer and Administration Improvements

- Customer medicine browsing, pharmacy discovery, prescription upload, checkout, payment status screens, and order tracking.
- Expiry-aware medicine listings so expired inventory is not exposed to customers.
- Admin features for pharmacy and user management, reviews, payments, branch requests, shifts, and pharmacy records.
- Improved authentication, account-status handling, navigation, dashboards, and responsive UI styling.

## Technology

- Frontend: React + Vite
- Backend: Node.js + Express + MongoDB
- Real-time events: Socket.IO

## Project Structure

- `medzone-fyp/` — React web application.
- `backend/` — Express API, database models, authentication, and business logic.
- `ai-backend/` — AI assistant service.

## Setup

Configure each service with its own local `.env` file. These files are intentionally excluded from version control. Install dependencies in the relevant frontend/backend directories, then run their development scripts.

## Security Audit and Diagnostic Fixes

The latest security audit and diagnostic pass addressed critical issues across authentication, uploads, and order processing:

- Restricted prescription, chat-image, and verification-document downloads to authorized users instead of serving sensitive uploads publicly.
- Added strict filename and path checks for protected uploads to prevent invalid file access.
- Added input type validation to block MongoDB operator-injection payloads in authentication and filtering flows.
- Validated prescription uploads against their expected path, presence on disk, and ownership before allowing prescription-only orders.
- Strengthened role and ownership checks throughout branch, cashier, CEO, chat, medicine, payment, and order workflows.
- Switched the authentication cookie to a browser-session cookie so it is cleared when the browser closes, while keeping token expiry server-configurable.
- Updated the environment template to document the cookie/session behavior without exposing any real credentials.
