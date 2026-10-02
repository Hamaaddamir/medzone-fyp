import axios from "axios";

// Backend origin — override with VITE_API_URL in production deployments
// (defaults to localhost for local development).
export const BACKEND_ORIGIN = import.meta.env.VITE_API_URL || "http://localhost:5000";
const BACKEND_URL = `${BACKEND_ORIGIN}/api`;

// Prefixes a backend-hosted path (e.g. "/uploads/documents/x.pdf") with the
// backend origin so uploaded files resolve correctly in any environment.
//
// Only "/uploads/" is sent to the backend, because that is the whole of what
// the backend serves: one express.static mount on /uploads/medicines plus four
// guarded routes for prescriptions, chat, documents and settlements. The mount
// was deliberately narrowed to that single folder (see the comment above it in
// server.js), so a new media route has to live under /uploads/ to be served at
// all.
//
// Everything else relative is a frontend asset out of public/ and must resolve
// against the frontend origin. The curated medicine photos in
// /images/medicines/ were being sent to the backend, which 404s them, so every
// card fell back to the placeholder while the catalogue modal — which builds
// its <img src> without this helper — showed the real photo.
export const mediaUrl = (path) => {
  if (!path) return "";
  // Already absolute, or a locally-generated preview (URL.createObjectURL) or
  // inline data URI — prefixing any of these with the backend origin would
  // corrupt them.
  if (/^(https?:|blob:|data:)/i.test(path)) return path;
  if (!path.startsWith("/uploads/")) return path;
  return `${BACKEND_ORIGIN}${path}`;
};

const api = axios.create({
  baseURL: BACKEND_URL,
  withCredentials: true,
  headers: {
    "Content-Type": "application/json",
  },
});

// Automatically attach Bearer token from localStorage for cross-origin requests
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem("medzone_token");
    if (token) {
      config.headers = config.headers || {};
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
    // Offline / network error detection
    if (error.message === "Network Error" || (typeof navigator !== "undefined" && navigator.onLine === false)) {
      error.userMessage = "You appear to be offline. Please check your connection and try again.";
    }

    // Endpoints where a 401 means "the credential you just typed was wrong",
    // NOT "your session has expired". The manager credit-limit override is the
    // case: it is submitted from the CASHIER's session, so treating its 401 as
    // an expired token logged the cashier out and destroyed the in-progress
    // sale every time a manager mistyped their password.
    // A 401 from these means "the password you just typed is wrong", not "your
    // session has expired". Treating them as expiry signs the user out and
    // destroys whatever they were in the middle of.
    //
    // /validate-password (E1) booted the CASHIER when a manager fat-fingered
    // their password at the till, taking the in-progress sale with it.
    // /approve (E2) is the same trap pointed at the MANAGER: a mistyped
    // password on their own device would log them out mid-approval — and since
    // the request expires in 60 seconds, they could not log back in and retry
    // before the cashier's window closed.
    const CREDENTIAL_CHECK_PATHS = [
      "/credit-override/validate-password",
      "/credit-override/approve",
    ];
    const isCredentialCheck = CREDENTIAL_CHECK_PATHS.some((p) =>
      (error.config?.url || "").includes(p)
    );

    if (error.response?.status === 401 && !isCredentialCheck) {
      // Token expired or invalid
      sessionStorage.removeItem("authUser");
      localStorage.removeItem("authUser");
      localStorage.removeItem("medzone_token");

      // Prevent redirecting when a guest is on a public page or when trying to validate an old/expired token on startup.
      // Only the genuinely public /medzone/* sub-routes are listed here — a 401
      // on a protected one (profile, track-order, notifications, chats) should
      // still redirect, otherwise the user is left on a page expecting auth
      // with no session and no way back to /login.
      const publicMedzonePrefixes = ["/medzone/pharmacies", "/medzone/medicines", "/medzone/about", "/medzone/emergency", "/medzone/explore-map"];
      // /rider/signup is a public page that calls the API while nobody is signed
      // in (the debounced phone check), so without it here a guest gets bounced
      // to /login mid-form on the first 401.
      const publicPaths = ["/medzone", "/login", "/signup", "/rider/signup", "/login-admin", "/admin-login", "/"];
      const isPublicPath =
        publicPaths.includes(window.location.pathname) ||
        publicMedzonePrefixes.some(prefix => window.location.pathname.startsWith(prefix));

      if (!isPublicPath) {
        window.location.href = "/login";
      }
    }

    // An admin suspending or banning an account mid-session: the backend's
    // protect middleware starts returning this code, so evict the stale session
    // instead of leaving the user on a dashboard where every call fails.
    // Scoped to these two codes only, so ordinary 403s (role/approval/
    // subscription guards) still fall through to their caller unchanged.
    const blockCode = error.response?.data?.code;
    const isBlocked = blockCode === "ACCOUNT_SUSPENDED" || blockCode === "ACCOUNT_BANNED";
    // The login request itself answers with these codes too — Login.jsx renders
    // that response, so redirecting here would wipe the message it needs.
    const isLoginRequest = error.config?.url?.includes("/auth/login");

    if (error.response?.status === 403 && isBlocked && !isLoginRequest) {
      sessionStorage.removeItem("authUser");
      localStorage.removeItem("authUser");
      localStorage.removeItem("medzone_token");
      if (window.location.pathname !== "/login") {
        window.location.href = "/login";
      }
    }

    return Promise.reject(error);
  }
);

export default api;