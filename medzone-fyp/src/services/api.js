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

// Add request interceptor to include auth token
api.interceptors.request.use(
  (config) => {
    const token = sessionStorage.getItem("authToken");
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Add response interceptor to handle errors
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      // Token expired or invalid
      sessionStorage.removeItem("authToken");
      sessionStorage.removeItem("authUser");
      localStorage.removeItem("authToken");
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