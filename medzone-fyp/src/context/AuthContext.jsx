import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import api from "../services/api";

const AuthContext = createContext();

// Auth lives in an httpOnly cookie, which the browser scopes to the whole
// browser rather than to one tab. Signing in as a second account therefore
// replaces the credential every open tab is using, and there is no way to
// isolate that per tab from JavaScript — the cookie is not readable, and
// sessionStorage cannot hold something the browser attaches automatically.
//
// So instead of trying to keep two identities alive at once, tabs agree on one:
// this channel announces every sign-in and sign-out, and any tab whose in-memory
// user no longer matches the cookie stops rather than silently adopting the new
// identity. Without it, a pharmacist tab that regained focus would quietly
// re-render as whoever had just logged in elsewhere, with its own API calls now
// running as that account.
const AUTH_CHANNEL = "medzone-auth";

const openAuthChannel = () => {
  try {
    return typeof BroadcastChannel === "function" ? new BroadcastChannel(AUTH_CHANNEL) : null;
  } catch {
    return null; // Unsupported or blocked — the focus check below still covers it.
  }
};

// An applicant whose application is pending — pharmacist, CEO, or rider — must
// not be treated as authenticated just because a stale cookie still resolves
// via /auth/me — mirrors the login-route gate in routes/auth.js. `isApproved`
// defaults to true only for user/admin (models/User.js), so this is inert for
// them. resubmitRequired is the one exception: that account still needs a
// session to reach the document re-upload screen (ResubmitGate), so it is not
// locked out here.
const isPendingApproval = (u) => !!u && !u.isApproved && !u.resubmitRequired;

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const isAuthenticated = !!user;

  // The identity this tab believes it is. Compared against whatever /auth/me
  // returns so a swap is detected even if the broadcast never arrives.
  const sessionUserId = useRef(null);
  const channelRef = useRef(null);

  const rememberSession = useCallback((nextUser) => {
    sessionUserId.current = nextUser?._id ? String(nextUser._id) : null;
    setUser(nextUser);
  }, []);

  // Someone else's session has taken over this browser. Drop local state and send
  // the tab to the login page with an explanation, rather than letting it act as
  // an account the person in front of it did not choose here.
  const evictStaleSession = useCallback(() => {
    sessionUserId.current = null;
    setUser(null);
    localStorage.removeItem("medzone_token");
    const target = "/login?switched=1";
    if (!window.location.pathname.startsWith("/login")) {
      window.location.href = target;
    }
  }, []);

  // A pending pharmacist/CEO must never be left looking authenticated just
  // because their cookie still resolves — drop the session, clear the cookie,
  // and send them to the page that actually explains their state.
  const sendToPendingApproval = useCallback(() => {
    sessionUserId.current = null;
    setUser(null);
    localStorage.removeItem("medzone_token");
    api.post("/auth/logout").catch(() => {});
    if (!window.location.pathname.startsWith("/pending-approval")) {
      window.location.href = "/pending-approval";
    }
  }, []);

  useEffect(() => {
    let active = true;
    api.get("/auth/me")
      .then((response) => {
        if (!active) return;
        const fresh = response.data.user || null;
        if (isPendingApproval(fresh)) {
          sendToPendingApproval();
        } else {
          rememberSession(fresh);
        }
      })
      .catch(() => active && rememberSession(null))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [rememberSession, sendToPendingApproval]);

  // Re-fetches the current user from the backend (e.g. after a Stripe
  // subscription payment so isSubscribed/subscriptionExpiry aren't stale).
  //
  // useCallback matters beyond re-render cost here: PharmacistLayout and CeoLayout
  // register this as a window "focus" listener, and an unstable identity meant
  // every render added a listener while removing a different, already-detached one.
  const refreshUser = useCallback(async () => {
    try {
      const response = await api.get("/auth/me");
      const fresh = response.data.user || null;

      // The cookie now belongs to a different account than this tab was using.
      if (sessionUserId.current && String(fresh?._id) !== sessionUserId.current) {
        evictStaleSession();
        return;
      }

      // An admin approved/rejected/flagged this account since the last check —
      // re-evaluate the pending-approval gate rather than blindly re-adopting it.
      if (isPendingApproval(fresh)) {
        sendToPendingApproval();
        return;
      }

      rememberSession(fresh);
    } catch (err) {
      // An admin banned or suspended this account mid-session. The api.js
      // interceptor already redirects to /login for this code, but that
      // navigation is not instant — clear local state now so nothing here
      // keeps rendering as the now-blocked account in the meantime.
      const code = err.response?.data?.code;
      if (code === "ACCOUNT_BANNED" || code === "ACCOUNT_SUSPENDED") {
        sessionUserId.current = null;
        setUser(null);
        return;
      }
      // Otherwise ignore — keep existing user state on a transient failure
    }
  }, [evictStaleSession, rememberSession, sendToPendingApproval]);

  // Listen for sign-ins and sign-outs in sibling tabs, and re-check on focus as a
  // fallback for browsers where BroadcastChannel is unavailable or the message
  // was missed (a tab restored from bfcache, for instance).
  useEffect(() => {
    const channel = openAuthChannel();
    channelRef.current = channel;

    const onAuthEvent = (event) => {
      const { type, userId } = event.data || {};
      if (type === "logout") {
        if (sessionUserId.current) evictStaleSession();
        return;
      }
      if (type === "login" && sessionUserId.current && String(userId) !== sessionUserId.current) {
        evictStaleSession();
      }
    };
    channel?.addEventListener("message", onAuthEvent);

    const onFocus = () => {
      if (sessionUserId.current) refreshUser();
    };
    window.addEventListener("focus", onFocus);

    return () => {
      channel?.removeEventListener("message", onAuthEvent);
      channel?.close();
      channelRef.current = null;
      window.removeEventListener("focus", onFocus);
    };
  }, [evictStaleSession, refreshUser]);

  const announce = (type, userId) => {
    try {
      channelRef.current?.postMessage({ type, userId: userId ? String(userId) : null });
    } catch {
      // Channel closed mid-teardown — the focus check still covers it.
    }
  };

  const login = ({ user: newUser, token }) => {
    const fullUser = newUser?.user || newUser;
    if (!fullUser) return null;

    if (token) {
      localStorage.setItem("medzone_token", token);
    }

    // SECURITY: If user is admin but they're on /login (user login page), BLOCK them
    const currentPath = window.location.pathname;
    if (fullUser.role === 'admin' && currentPath === '/login') {
      sessionStorage.clear();
      localStorage.removeItem("medzone_token");

      // Clear backend httpOnly cookie too so /auth/me doesn't re-authenticate
      api.post('/auth/logout').catch(() => {});

      rememberSession(null);

      // Throw an error so Login.jsx displays the message and does NOT navigate
      const err = new Error('Admins must use the admin login page');
      err.response = { data: { message: 'Admins must use the admin login page' } };
      throw err;
    }

    rememberSession(fullUser);
    announce("login", fullUser._id);
    return fullUser;
  };

  const signup = ({ user: newUser, token }) => {
    login({ user: newUser, token });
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
    } catch (err) {
      // A network failure must still clear the frontend — otherwise a user
      // offline can never sign out. But a deliberate refusal is different: the
      // server kept the cookie, so clearing local state here would leave the
      // two disagreeing, showing a signed-out UI on a still-live session.
      // Rethrow so the caller can act on it (the rider layout opens its
      // clock-out prompt).
      const code = err?.code || err?.response?.data?.code;
      if (code === 'SHIFT_OPEN') {
        throw err?.response?.data || err;
      }
      // Anything else: ignore and clear the frontend.
    }

    // Signing out drops the cookie every tab shares, so tell them before this one
    // navigates away and tears the channel down.
    announce("logout", null);

    sessionStorage.clear();
    localStorage.removeItem("medzone_token");

    sessionUserId.current = null;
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
