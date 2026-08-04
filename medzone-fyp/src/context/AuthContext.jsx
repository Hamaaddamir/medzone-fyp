import React, { createContext, useContext, useEffect, useState } from "react";
import api from "../services/api";

const AuthContext = createContext();

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(null);
  const [loading, setLoading] = useState(true);

  const isAuthenticated = !!token;
  const TOKEN_KEY = "authToken";
  const USER_KEY = "authUser";

  // Restore auth on page load
  useEffect(() => {
    const restoreAuth = async () => {
      // Check both sessionStorage and localStorage for compatibility
      const storedToken = sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY);
      const storedUser = sessionStorage.getItem(USER_KEY) || localStorage.getItem(USER_KEY);

      if (storedToken) {
        try {
          // Set token in headers
          if (api?.defaults?.headers) {
            api.defaults.headers.common["Authorization"] = `Bearer ${storedToken}`;
          }

          // Try to get fresh user data from backend
          const res = await api.get("/auth/me");

          if (res.data?.success && res.data.user) {
            setToken(storedToken);
            setUser(res.data.user);
            // Save to both storages
            sessionStorage.setItem(TOKEN_KEY, storedToken);
            sessionStorage.setItem(USER_KEY, JSON.stringify(res.data.user));
            localStorage.setItem(TOKEN_KEY, storedToken);
            localStorage.setItem(USER_KEY, JSON.stringify(res.data.user));
          } else {
            throw new Error("Invalid user data");
          }
        } catch (err) {
          console.error("Auth restore failed:", err);
          // Clear everything on failure
          setToken(null);
          setUser(null);
          sessionStorage.removeItem(TOKEN_KEY);
          sessionStorage.removeItem(USER_KEY);
          localStorage.removeItem(TOKEN_KEY);
          localStorage.removeItem(USER_KEY);
          if (api?.defaults?.headers) {
            delete api.defaults.headers.common["Authorization"];
          }
        }
      } else {
        // No token found
        setToken(null);
        setUser(null);
      }
      setLoading(false);
    };

    restoreAuth();
  }, []);

  const login = ({ token: newToken, user: newUser }) => {
    if (!newToken) return;
    setToken(newToken);
    setUser(newUser || null);
    // Save to BOTH sessionStorage and localStorage
    sessionStorage.setItem(TOKEN_KEY, newToken);
    localStorage.setItem(TOKEN_KEY, newToken);
    if (newUser) {
      sessionStorage.setItem(USER_KEY, JSON.stringify(newUser));
      localStorage.setItem(USER_KEY, JSON.stringify(newUser));
    }
    if (api?.defaults?.headers) {
      api.defaults.headers.common["Authorization"] = `Bearer ${newToken}`;
    }
  };

  const signup = ({ token: newToken, user: newUser }) => {
    login({ token: newToken, user: newUser }); // Reuse login logic
  };

  const logout = () => {
    setToken(null);
    setUser(null);
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(USER_KEY);
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    if (api?.defaults?.headers) {
      delete api.defaults.headers.common["Authorization"];
    }
  };

  return (
    <AuthContext.Provider value={{ user, token, isAuthenticated, loading, login, signup, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}

export default AuthContext;