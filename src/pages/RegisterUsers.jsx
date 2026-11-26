import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import axios from "axios";
import "./RegisterUsers.css";

// USER SERVER (5001)
const API_BASE =
  window.location.hostname === "localhost"
    ? "http://localhost:5001"
    : "https://user-register-server-5001.onrender.com";

// DEPOSIT SERVER (5002)
const DEPOSIT_API_BASE =
  window.location.hostname === "localhost"
    ? "http://localhost:5002"
    : "https://deposit-and-join-tournament-server-5002.onrender.com";

// Kitni rows ek baar me dikhani hain (baaki "Show more" se)
const PAGE_SIZE = 100;

// Auto refresh interval (sirf jab tab visible ho)
const REFRESH_MS = 5000;

/*
  Sirf memory me cache (localStorage me nahi), kyunki isme
  email/password jaisa sensitive data hai. Admin dusre page par
  jaakar wapas aaye to list turant dikhegi.
*/
let usersMemoryCache = null;

// ADMIN JWT AUTH
const getAdminAuthConfig = () => {
  const token = localStorage.getItem("adminToken");

  if (!token) {
    throw new Error("Admin token missing. Please login again.");
  }

  return {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  };
};

/* ============================================================
   DATE HELPERS
   Server register_time_ist ka format: "26/11/2026, 3:45:12 pm" (IST)
   new Date() is format ko galat padhta hai, isliye pehle manually
   parse karke IST se UTC me convert karte hain.
   ============================================================ */

const parseRegisterTime = (value) => {
  if (!value) return null;

  // Server format: "26/11/2026, 3:45:12 pm" (IST)
  const match = String(value)
    .trim()
    .match(
      /^(\d{1,2})\/(\d{1,2})\/(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i
    );

  if (match) {
    const day = Number(match[1]);
    const month = Number(match[2]);
    const year = Number(match[3]);
    let hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = Number(match[6] || 0);
    const meridiem = match[7]?.toLowerCase();

    if (meridiem === "pm" && hour < 12) hour += 12;
    if (meridiem === "am" && hour === 12) hour = 0;

    // IST = UTC + 5:30
    return new Date(
      Date.UTC(year, month - 1, day, hour, minute, second) -
        5.5 * 60 * 60 * 1000
    );
  }

  const date = new Date(value);

  return Number.isNaN(date.getTime()) ? null : date;
};

const formatDate = (dateValue) => {
  if (!dateValue) return "—";

  const date = parseRegisterTime(dateValue);

  if (!date) return "Invalid date";

  return date.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  });
};

const mapUsers = (rawUsers) =>
  (Array.isArray(rawUsers) ? rawUsers : []).map((u) => ({
    id: u.id,
    profileId: u.profile_id,
    name: u.username,
    email: u.email,
    userPassword: u["User Password"] || "******",
    balance: Number(u.balance) || 0,
    register_time_ist: u.register_time_ist,
    createdAt: u.register_time_ist || u.createdAt,
  }));

/* ============================================================
   TABLE ROW (memo: data na badle to dobara render nahi hoti)
   ============================================================ */

const UserRow = memo(
  ({ user, index, actionLoading, onRequestAction }) => (
    <tr>
      <td className="register-index">{index}</td>

      <td>
        <span className="register-profile-id">
          {user.profileId || "—"}
        </span>
      </td>

      <td>
        <div className="register-player">
          <span className="register-player-avatar">
            {(user.name || "P").charAt(0).toUpperCase()}
          </span>

          <strong>{user.name || "Unknown Player"}</strong>
        </div>
      </td>

      <td className="register-email">{user.email || "—"}</td>

      <td className="center-cell">
        <span className="register-password">
          {user.userPassword}
        </span>
      </td>

      <td className="center-cell">
        <span
          className={`register-balance ${
            user.balance > 0 ? "has-balance" : ""
          }`}
        >
          ₹{user.balance.toLocaleString("en-IN")}
        </span>
      </td>

      <td className="register-date">
        {formatDate(user.createdAt)}
      </td>

      <td>
        <div className="register-actions">
          <button
            type="button"
            className="register-action-btn clear-btn"
            onClick={() => onRequestAction("clear", user)}
            disabled={actionLoading}
            title="Clear approved deposit history"
          >
            <span>⌫</span>
            Clear
          </button>

          <button
            type="button"
            className="register-action-btn edit-btn"
            disabled
            title="Coming soon"
          >
            <span>✎</span>
            Edit
          </button>

          <button
            type="button"
            className="register-action-btn delete-btn"
            onClick={() => onRequestAction("delete", user)}
            disabled={actionLoading}
            title="Delete player permanently"
          >
            <span>×</span>
            Delete
          </button>
        </div>
      </td>
    </tr>
  )
);

/* ============================================================
   COMPONENT
   ============================================================ */

const RegisterUsers = () => {
  // Cache ho to turant dikhao
  const [users, setUsers] = useState(() => usersMemoryCache || []);

  const [loading, setLoading] = useState(
    () => usersMemoryCache === null
  );

  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState(null);
  const [pendingAction, setPendingAction] = useState(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const requestIdRef = useRef(0);
  const inFlightRef = useRef(false);
  const authFailedRef = useRef(false);

  const showToast = (message, type = "success") => {
    setToast({
      message,
      type,
      id: Date.now(),
    });
  };

  /* ============================================================
     LOAD USERS FROM SERVER 5001
     silent = true  => loader/error nahi dikhata (background refresh)
     manual = true  => Refresh button ka spinner chalata hai
     ============================================================ */

  const loadUsers = useCallback(
    async ({ silent = false, manual = false } = {}) => {
      // Background refresh tab skip jab pehli request abhi chal rahi ho
      if (silent && inFlightRef.current) return;

      const requestId = ++requestIdRef.current;

      inFlightRef.current = true;

      if (manual) setRefreshing(true);

      try {
        if (!silent) setError("");

        const res = await axios.get(
          `${API_BASE}/api/admin/users`,
          getAdminAuthConfig()
        );

        // Purana response ignore karo
        if (requestId !== requestIdRef.current) return;

        authFailedRef.current = false;

        const list = mapUsers(res.data?.users);

        usersMemoryCache = list;

        // Data same ho to re-render hi nahi
        setUsers((previous) =>
          JSON.stringify(previous) === JSON.stringify(list)
            ? previous
            : list
        );

        setError("");
      } catch (err) {
        if (requestId !== requestIdRef.current) return;

        const status = err.response?.status;

        console.error(
          "❌ Load users error:",
          err.response?.data || err.message
        );

        // Token expire/galat ho to auto-refresh band
        if (status === 401 || status === 403) {
          authFailedRef.current = true;
        }

        // Background refresh fail ho to purani list dikhti rahe
        if (!silent || status === 401 || status === 403) {
          setError(
            `Failed to load users: ${
              err.response?.data?.message ||
              err.response?.data?.error ||
              err.response?.statusText ||
              err.message ||
              "Server not reachable"
            }`
          );
        }
      } finally {
        if (requestId === requestIdRef.current) {
          inFlightRef.current = false;
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    []
  );

  /* ============================================================
     INITIAL LOAD
     ============================================================ */

  useEffect(() => {
    loadUsers({ silent: usersMemoryCache !== null });

    return () => {
      // Pending responses ko invalidate karo
      requestIdRef.current += 1;
    };
  }, [loadUsers]);

  /* ============================================================
     AUTO REFRESH (bina page refresh ke naye users dikhte hain)
     1) Har 5 sec me (sirf jab tab visible ho)
     2) Tab wapas khulte hi
     3) Internet wapas aate hi
     ============================================================ */

  useEffect(() => {
    const refreshIfVisible = () => {
      if (
        document.visibilityState === "visible" &&
        !authFailedRef.current
      ) {
        loadUsers({ silent: true });
      }
    };

    const interval = setInterval(refreshIfVisible, REFRESH_MS);

    document.addEventListener("visibilitychange", refreshIfVisible);
    window.addEventListener("online", refreshIfVisible);

    return () => {
      clearInterval(interval);

      document.removeEventListener(
        "visibilitychange",
        refreshIfVisible
      );

      window.removeEventListener("online", refreshIfVisible);
    };
  }, [loadUsers]);

  /* ============================================================
     CLEAR APPROVED DEPOSITS - SERVER 5002
     ============================================================ */

  const clearApprovedHistory = async (profileId) => {
    try {
      const res = await axios.delete(
        `${DEPOSIT_API_BASE}/api/admin/clear-approved/${profileId}`,
        getAdminAuthConfig()
      );

      if (res.data?.success) {
        showToast(
          `${res.data.cleared || 0} approved deposits cleared. Wallet balance was not changed by this request.`,
          "success"
        );

        // Poori list spinner ke saath nahi, chupchap refresh
        loadUsers({ silent: true });
      } else {
        showToast(
          res.data?.message ||
            "Server returned an unsuccessful response.",
          "error"
        );
      }
    } catch (err) {
      console.error(
        "❌ Clear history error:",
        err.response?.status,
        err.response?.data || err.message
      );

      showToast(
        `Clear failed: ${
          err.response?.data?.message ||
          err.response?.data?.error ||
          err.message ||
          "Please try again"
        }`,
        "error"
      );
    }
  };

  /* ============================================================
     DELETE USER - SERVER 5001
     ============================================================ */

  const handleDelete = async (id) => {
    try {
      await axios.delete(
        `${API_BASE}/api/admin/users/${id}`,
        getAdminAuthConfig()
      );

      showToast("Player deleted successfully.", "success");

      // Server ne delete kar diya => list se turant hata do
      setUsers((previous) => {
        const next = previous.filter((item) => item.id !== id);

        usersMemoryCache = next;

        return next;
      });

      // Aur background me server se sync
      loadUsers({ silent: true });
    } catch (err) {
      console.error(
        "Delete error:",
        err.response?.data || err.message
      );

      showToast(
        `Delete failed: ${
          err.response?.data?.message ||
          err.response?.data?.error ||
          err.message ||
          "Please try again"
        }`,
        "error"
      );
    }
  };

  /* ============================================================
     CONFIRMATION MODAL
     ============================================================ */

  const requestAction = useCallback((type, user) => {
    setPendingAction({ type, user });
  }, []);

  const executePendingAction = async () => {
    if (!pendingAction || actionLoading) return;

    const action = pendingAction;

    setPendingAction(null);
    setActionLoading(true);

    try {
      if (action.type === "clear") {
        await clearApprovedHistory(action.user.profileId);
      }

      if (action.type === "delete") {
        await handleDelete(action.user.id);
      }
    } finally {
      setActionLoading(false);
    }
  };

  // AUTO-HIDE TOAST
  useEffect(() => {
    if (!toast) return undefined;

    const timer = setTimeout(() => {
      setToast(null);
    }, 4000);

    return () => clearTimeout(timer);
  }, [toast]);

  const isClearAction = pendingAction?.type === "clear";

  const visibleUsers = users.slice(0, visibleCount);

  const remainingCount = users.length - visibleUsers.length;

  return (
    <div className="register-page">
      {/* TOAST NOTIFICATION */}
      {toast && (
        <div
          className={`register-toast ${toast.type}`}
          role="status"
          key={toast.id}
        >
          <span className="register-toast-icon">
            {toast.type === "success" ? "✓" : "!"}
          </span>

          <span className="register-toast-message">
            {toast.message}
          </span>

          <button
            type="button"
            className="register-toast-close"
            onClick={() => setToast(null)}
            aria-label="Close notification"
          >
            ×
          </button>
        </div>
      )}

      {/* PAGE HEADER */}
      <header className="register-header">
        <div className="register-heading">
          <div className="register-eyebrow">
            <span className="register-eyebrow-line" />
            ESPORTS CONTROL CENTER
          </div>

          <h1>
            Registered <span>Players</span>
          </h1>

          <p>
            Manage BGMI player accounts, wallet information and registration
            records.
          </p>
        </div>

        <div className="register-header-actions">
          <div className="register-player-count">
            <span className="register-count-icon">♟</span>
            <div>
              <strong>{users.length}</strong>
              <small>TOTAL PLAYERS</small>
            </div>
          </div>

          <button
            type="button"
            className="register-refresh-btn"
            onClick={() => loadUsers({ manual: true })}
            disabled={refreshing || loading}
          >
            <span
              className={
                refreshing || loading ? "refresh-spinning" : ""
              }
            >
              ↻
            </span>
            {refreshing || loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </header>

      {/* ERROR MESSAGE */}
      {error && (
        <div className="register-error">
          <span className="register-error-icon">!</span>

          <div className="register-error-content">
            <strong>Unable to load players</strong>
            <p>{error}</p>
            <small>Check your backend connection and admin login.</small>
          </div>

          <button
            type="button"
            onClick={() => {
              authFailedRef.current = false;
              loadUsers({ manual: true });
            }}
            className="register-error-retry"
          >
            Retry
          </button>
        </div>
      )}

      {/* TABLE PANEL */}
      <section className="register-panel">
        <div className="register-panel-header">
          <div>
            <div className="register-panel-kicker">
              <span className="register-live-dot" />
              PLAYER DATABASE
            </div>

            <h2>All Registered Accounts</h2>

            <p>Player details fetched from the registration server.</p>
          </div>

          <div className="register-table-count">
            {users.length} RECORDS
          </div>
        </div>

        {loading && users.length === 0 ? (
          <div className="register-loading">
            <div className="register-loader" />
            <strong>Loading BGMI players...</strong>
            <span>Connecting to player database</span>
          </div>
        ) : (
          <div className="register-table-scroll">
            <table className="register-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>PROFILE ID</th>
                  <th>PLAYER</th>
                  <th>EMAIL ADDRESS</th>
                  <th className="center-cell">PASSWORD</th>
                  <th className="center-cell">BALANCE</th>
                  <th>REGISTER TIME</th>
                  <th className="center-cell">ACTIONS</th>
                </tr>
              </thead>

              <tbody>
                {visibleUsers.map((user, position) => (
                  <UserRow
                    key={user.id}
                    user={user}
                    index={position + 1}
                    actionLoading={actionLoading}
                    onRequestAction={requestAction}
                  />
                ))}

                {!loading && users.length === 0 && (
                  <tr>
                    <td colSpan="8">
                      <div className="register-empty">
                        <div className="register-empty-icon">♟</div>
                        <strong>No players found</strong>
                        <p>
                          Registered BGMI players will appear here.
                        </p>

                        <button
                          type="button"
                          onClick={() => loadUsers({ manual: true })}
                          className="register-empty-refresh"
                        >
                          Refresh list
                        </button>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {remainingCount > 0 && (
          <div style={{ textAlign: "center", padding: "16px" }}>
            <button
              type="button"
              className="register-refresh-btn"
              onClick={() =>
                setVisibleCount((count) => count + PAGE_SIZE)
              }
            >
              Show more ({remainingCount} remaining)
            </button>
          </div>
        )}

        <div className="register-panel-footer">
          <span>
            <i className="register-footer-dot" />
            DATABASE CONNECTION
          </span>

          <span>
            SOURCE: <strong>USER SERVER · PORT 5001</strong>
          </span>
        </div>
      </section>

      {/* CUSTOM CONFIRMATION MODAL */}
      {pendingAction && (
        <div
          className="register-modal-backdrop"
          onClick={() => !actionLoading && setPendingAction(null)}
        >
          <div
            className="register-confirm-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="register-confirm-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div
              className={`register-confirm-icon ${
                isClearAction ? "confirm-clear" : "confirm-delete"
              }`}
            >
              {isClearAction ? "⌫" : "!"}
            </div>

            <div className="register-confirm-kicker">
              ADMIN CONFIRMATION
            </div>

            <h2 id="register-confirm-title">
              {isClearAction ? "Clear approved history?" : "Delete player?"}
            </h2>

            <p>
              {isClearAction
                ? `You are about to clear approved deposit history for ${pendingAction.user.profileId}. This request targets deposit history on server 5002.`
                : `You are about to permanently delete ${pendingAction.user.name || "this player"} from the registration server.`}
            </p>

            {isClearAction && (
              <div className="register-wallet-note">
                <span>i</span>
                This action is intended to clear approved deposit history only.
                Verify your backend endpoint behavior before confirming.
              </div>
            )}

            <div className="register-confirm-actions">
              <button
                type="button"
                className="register-cancel-btn"
                onClick={() => setPendingAction(null)}
                disabled={actionLoading}
              >
                Cancel
              </button>

              <button
                type="button"
                className={`register-confirm-btn ${
                  isClearAction ? "confirm-clear-btn" : "confirm-delete-btn"
                }`}
                onClick={executePendingAction}
                disabled={actionLoading}
              >
                {actionLoading
                  ? "Please wait..."
                  : isClearAction
                  ? "Yes, clear history"
                  : "Yes, delete player"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default RegisterUsers;