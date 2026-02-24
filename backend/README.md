# MeDZone Backend API

Express.js backend with JWT authentication for the MeDZone healthcare application.

## Features

- ✅ JWT-based authentication with HttpOnly cookies
- ✅ Password hashing with bcryptjs
- ✅ Role-based authorization (User/Pharmacist)
- ✅ MongoDB database integration
- ✅ CORS enabled for frontend communication
- ✅ Pharmacist approval system

## Prerequisites

- Node.js (v14 or higher)
- MongoDB (running locally or remote connection)

## Installation

```bash
npm install
```

## Environment Variables

Create a `.env` file in the root directory (or use the existing one):

```env
PORT=5000
NODE_ENV=development
MONGODB_URI=mongodb://localhost:27017/medzone
JWT_SECRET=your_secret_key_here
JWT_EXPIRE=7d
COOKIE_EXPIRE=7
FRONTEND_URL=http://localhost:5173
```

## Running the Server

**Development mode (with nodemon):**
```bash
npm run dev
```

**Production mode:**
```bash
npm start
```

Server will run on `http://localhost:5000`

## API Endpoints

### Authentication Routes

#### Sign Up
```http
POST /api/auth/signup
Content-Type: application/json

{
  "name": "John Doe",
  "email": "john@example.com",
  "password": "password123",
  "role": "user" // or "pharmacist"
}

// For pharmacist role, also include:
{
  "pharmacyName": "ABC Pharmacy",
  "licenseNumber": "LIC123456"
}
```

#### Login
```http
POST /api/auth/login
Content-Type: application/json

{
  "email": "john@example.com",
  "password": "password123"
}
```

#### Logout
```http
POST /api/auth/logout
```

#### Get Current User (Protected)
```http
GET /api/auth/me
```

#### Health Check
```http
GET /api/health
```

## Project Structure

```
backend/
├── config/
│   └── db.js              # MongoDB connection
├── middleware/
│   └── auth.js            # Authentication & authorization middleware
├── models/
│   └── User.js            # User model with password hashing
├── routes/
│   └── auth.js            # Authentication routes
├── utils/
│   └── jwt.js             # JWT utilities
├── .env                   # Environment variables
├── .gitignore
├── package.json
└── server.js              # Express server entry point
```

## Security Features

- Passwords are hashed using bcryptjs before storage
- JWT tokens stored in HttpOnly cookies (prevents XSS)
- SameSite cookie attribute for CSRF protection
- Role-based access control
- Input validation on all endpoints

## Testing

You can test the API using:
- Postman
- Thunder Client (VS Code extension)
- cURL
- Frontend application

Make sure MongoDB is running before starting the server.
