# Quick Reference Guide

## Running the Application

### First Time Setup
1. **Start MongoDB** (it should auto-start as a Windows service)
2. **Start Backend:**
   ```bash
   cd c:/Users/hamaa/OneDrive/Desktop/MeDZone/backend
   npm run dev
   ```
3. **Start Frontend:**
   ```bash
   cd c:/Users/hamaa/OneDrive/Desktop/MeDZone/medzone-fyp
   npm run dev
   ```

### When to Restart Servers

**Backend (`npm run dev` in backend folder):**
- ✅ **Auto-restarts** when you change `.js` files (thanks to nodemon)
- ❌ **Must restart manually** if you change `.env` file
- ❌ **Must restart manually** if you install new npm packages

**Frontend (`npm run dev` in medzone-fyp folder):**
- ✅ **Auto-reloads** when you change any React files
- ✅ **Hot reload** - changes appear instantly in browser

**When you see "EADDRINUSE" error:**
- This means the server is already running
- **Solution:** Just use the existing running server, don't start another one
- Or close all terminals and start fresh

---

## Viewing Backend Activity

### In the Backend Terminal

When backend is running, you'll see:

**Server Start:**
```
MongoDB Connected: localhost
Server running in development mode on port 5000
```

**User Signup:**
```
📝 Signup attempt: { email: 'user@test.com', role: 'user' }
✅ User created successfully: {
  id: 507f1f77bcf86cd799439011,
  email: 'user@test.com',
  role: 'user',
  isApproved: true
}
```

**Login:**
```
🔐 Login attempt: user@test.com
✅ Login successful: {
  email: 'user@test.com',
  role: 'user',
  isApproved: true
}
```

**Errors:**
```
❌ Signup failed: User already exists - user@test.com
❌ Login failed: Invalid password - user@test.com
```

### Viewing Database in MongoDB

**Option 1: MongoDB Compass (GUI)**
1. Download MongoDB Compass (free)
2. Connect to: `mongodb://localhost:27017`
3. Browse database: `medzone`
4. View collections: `users`

**Option 2: Command Line**
```bash
mongosh
use medzone
db.users.find().pretty()
```

---

## Common Issues & Solutions

### Issue 1: Backend Won't Start - "EADDRINUSE"
**Problem:** Port 5000 already in use

**Solution:**
1. Check running terminals - backend might already be running
2. Close duplicate terminal windows
3. If stuck, restart VS Code/Antigravity

### Issue 2: Frontend Keeps Refreshing
**Problem:** Infinite redirect loop

**Solution:** ✅ **FIXED** - Updated API interceptor to prevent this

### Issue 3: Cookies Not Set
**Problem:** Can't login, no cookie in browser

**Solution:** ✅ **FIXED** - Changed `sameSite` to 'lax'

### Issue 4: Can't See Backend Logs
**Problem:** Terminal shows nothing

**Solution:**
- Make sure you're looking at the **backend terminal** (not frontend)
- Backend terminal should show MongoDB connection message
- Try making a request (signup/login) to see logs

---

## File Locations

### Backend Logs
- **Terminal:** Where you ran `npm run dev` in backend folder
- **Shows:** User creation, login attempts, errors

### Frontend Logs  
- **Browser Console:** F12 → Console tab
- **Shows:** React errors, API call results

### Database
- **Location:** `C:\Program Files\MongoDB\Server\[version]\data`
- **View with:** MongoDB Compass or mongosh

---

## Admin User

**Email:** admin@medzone.com  
**Password:** admin123

**Access:** http://localhost:5173/admin/dashboard

---

## Port Reference

| Service | Port | URL |
|---------|------|-----|
| Frontend | 5173 | http://localhost:5173 |
| Backend API | 5000 | http://localhost:5000/api |
| MongoDB | 27017 | mongodb://localhost:27017 |

---

## Quick Commands

```bash
# Create admin user (run once)
cd backend
node createAdmin.js

# Start backend
cd backend
npm run dev

# Start frontend
cd medzone-fyp
npm run dev

# View MongoDB data
mongosh
use medzone
db.users.find()
```
