// src/utils/auth.js

export const isLocalhostOrigin = () => {
  if (typeof window === "undefined") return false;
  return (
    window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1"
  );
};

export const isPreviewProxyHost = () => {
  if (typeof window === "undefined") return false;
  return (
    process.env.NODE_ENV !== "production" &&
    window.location.hostname.endsWith(".run.app")
  );
};

export const getAdminAuthApiBase = () => {
  const envUrl = (process.env.REACT_APP_API_BASE || "").trim().replace(/\/+$/, "");
  if (
    isPreviewProxyHost() &&
    (!envUrl || envUrl === "https://admin-login-server-5000.onrender.com")
  ) {
    return "/__ca_proxy/auth";
  }
  if (envUrl) return envUrl;
  if (isLocalhostOrigin()) return "http://localhost:5000";
  return "https://admin-login-server-5000.onrender.com";
};

export const getTournamentApiBase = () => {
  const envUrl = (process.env.REACT_APP_TOURNAMENT_API_URL || "")
    .trim()
    .replace(/\/+$/, "");
  if (
    isPreviewProxyHost() &&
    (!envUrl || envUrl === "https://create-tournament-server-5005.onrender.com")
  ) {
    return "/__ca_proxy/tournament";
  }
  if (envUrl) return envUrl;
  if (isLocalhostOrigin()) return "http://localhost:5005";
  return "https://create-tournament-server-5005.onrender.com";
};

const logoutListeners = new Set();

export const onAdminLogout = (listener) => {
  if (typeof listener !== "function") return () => {};
  logoutListeners.add(listener);
  return () => {
    logoutListeners.delete(listener);
  };
};

export const getAdminToken = () => {
  try {
    return localStorage.getItem("adminToken") || "";
  } catch {
    return "";
  }
};

export const isAdminLoggedIn = () => {
  try {
    return (
      localStorage.getItem("bgmi_admin_logged_in") === "true" &&
      Boolean(localStorage.getItem("adminToken"))
    );
  } catch {
    return false;
  }
};

export const clearAdminSession = () => {
  try {
    localStorage.removeItem("adminToken");
    localStorage.removeItem("bgmi_admin_logged_in");
  } catch {
    // ignore storage errors
  }

  logoutListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // ignore listener errors
    }
  });

  if (
    typeof navigator !== "undefined" &&
    "serviceWorker" in navigator &&
    navigator.serviceWorker.controller
  ) {
    try {
      navigator.serviceWorker.controller.postMessage({
        type: "CLEAR_ALL_CACHES",
      });
    } catch {
      // ignore postMessage errors
    }
  }
};

export const logoutAdmin = (navigate) => {
  clearAdminSession();

  if (typeof navigate === "function") {
    navigate("/admin-login", { replace: true });
  } else if (typeof window !== "undefined") {
    window.location.replace("/admin-login");
  }
};
