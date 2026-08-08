import axios from "axios";

// Backend URL — change only if your backend runs on different port
const BACKEND_URL = "http://localhost:5000/api"; // ✅ Added /api

const api = axios.create({
  baseURL: BACKEND_URL,
  withCredentials: true,
  headers: {
    "Content-Type": "application/json",
  },
});

// Add response interceptor to handle errors
api.interceptors.response.use(
  (response) => response,
  (error) => {
    // Offline / network error detection
    if (error.message === "Network Error" || (typeof navigator !== "undefined" && navigator.onLine === false)) {
      error.userMessage = "You appear to be offline. Please check your connection and try again.";
    }

    if (error.response?.status === 401) {
      // Token expired or invalid
      sessionStorage.removeItem("authUser");
      localStorage.removeItem("authUser");

      // Prevent redirecting when a guest is on a public page or when trying to validate an old/expired token on startup
      const publicPaths = ["/medzone", "/login", "/signup", "/login-admin", "/admin-login", "/"];
      const isPublicPath = publicPaths.some(path =>
        window.location.pathname === path || window.location.pathname.startsWith("/medzone/")
      );

      if (!isPublicPath) {
        window.location.href = "/login";
      }
    }
    return Promise.reject(error);
  }
);

export default api;