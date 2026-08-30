import React, { createContext, useContext, useEffect, useState } from "react";
import api from "../services/api";

const AuthContext = createContext();

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const isAuthenticated = !!user;

  useEffect(() => {
    let active = true;
    api.get("/auth/me")
      .then((response) => active && setUser(response.data.user || null))
      .catch(() => active && setUser(null))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, []);

  // Re-fetches the current user from the backend (e.g. after a Stripe
  // subscription payment so isSubscribed/subscriptionExpiry aren't stale).
  const refreshUser = async () => {
    try {
      const response = await api.get("/auth/me");
      setUser(response.data.user || null);
    } catch {
      // Ignore — keep existing user state on a transient failure
    }
  };

  const login = ({ user: newUser }) => {
    const fullUser = newUser?.user || newUser;
    if (!fullUser) return null;

    // SECURITY: If user is admin but they're on /login (user login page), BLOCK them
    const currentPath = window.location.pathname;
    if (fullUser.role === 'admin' && currentPath === '/login') {
      // Clear the login attempt
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      localStorage.removeItem('authToken');
      localStorage.removeItem('authUser');
      sessionStorage.clear();

      // Clear backend httpOnly cookie too so /auth/me doesn't re-authenticate
      api.post('/auth/logout').catch(() => {});

      setUser(null);

      // Throw an error so Login.jsx displays the message and does NOT navigate
      const err = new Error('Admins must use the admin login page');
      err.response = { data: { message: 'Admins must use the admin login page' } };
      throw err;
    }

    setUser(fullUser);
    return fullUser;
  };

  const signup = ({ user: newUser }) => {
    login({ user: newUser });
  };

  const updateUser = (newUserData) => {
    setUser((currentUser) => {
      const updated = { ...currentUser, ...newUserData };
      return updated;
    });
  };

  const logout = async () => {
    // Tell backend to clear the cookie/session
    try {
      await api.post('/auth/logout');
    } catch {
      // Ignore error — still clear frontend
    }

    // Clear ALL auth data from storage
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    localStorage.removeItem('authToken');
    localStorage.removeItem('authUser');
    sessionStorage.clear();

    // Set user to null
    setUser(null);

    // Determine redirect based on CURRENT URL
    const currentPath = window.location.pathname;

    if (currentPath.startsWith('/admin')) {
      // Admin logged out from admin panel → go to admin login
      window.location.href = '/login-admin';
    } else {
      // User/pharmacist logged out → go to user login
      window.location.href = '/login';
    }
  };

  return (
    <AuthContext.Provider value={{ user, isAuthenticated, loading, login, signup, updateUser, refreshUser, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}

export default AuthContext;
