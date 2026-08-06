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

  const login = ({ user: newUser }) => {
    const fullUser = newUser?.user || newUser;
    if (!fullUser) return null;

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
    sessionStorage.clear();
    localStorage.removeItem("authToken");
    localStorage.removeItem("authUser");
    localStorage.removeItem("user");
    localStorage.removeItem("token");

    setUser(null);

    // Go to login page (not /medzone) so user sees Login / Sign Up / Browse as Guest
    window.location.replace("/login");
  };

  return (
    <AuthContext.Provider value={{ user, isAuthenticated, loading, login, signup, updateUser, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}

export default AuthContext;
