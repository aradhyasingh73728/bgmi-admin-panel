import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link } from "react-router-dom";
import axios from "axios";
import ConfirmModal from "../components/ConfirmModal";
import {
  IconAlert,
  IconBank,
  IconClose,
  IconEye,
  IconEyeOff,
  IconRefresh,
  IconSearch,
  IconShield,
  IconUsers,
} from "../components/Icons";
import { getAdminToken, onAdminLogout } from "../utils/auth";
import { useOnlineStatus } from "../utils/pwa";
import {
  formatINR,
  maskSecret,
  useDebounce,
  useVisibilityPolling,
} from "../utils/security";
import "./RegisterUsers.css";

const API_BASE =
  window.location.hostname === "localhost"
    ? "http://localhost:5001"
    : "https://user-register-server-5001.onrender.com";

const DEPOSIT_API_BASE =
  window.location.hostname === "localhost"
    ? "http://localhost:5002"
    : "https://deposit-and-join-tournament-server-5002.onrender.com";

const PAGE_SIZE = 25;
const REFRESH_MS = 12000;

let usersMemoryCache = null;

const getAdminAuthConfig = () => {
  const token = getAdminToken();
  if (!token) {
    throw new Error("Admin token missing. Please login again.");
  }
  return {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  };
};

const parseRegisterTime = (value) => {
  if (!value) return null;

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

    return new Date(
      Date.UTC(year, month - 1, day, hour, minute, second) - 5.5 * 60 * 60 * 1000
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
    userPassword: u["User Password"] || "",
    balance: Number(u.balance) || 0,
    register_time_ist: u.register_time_ist,
    createdAt: u.register_time_ist || u.createdAt,
  }));

const UserRow = memo(
  ({
    user,
    index,
    isRevealed,
    isOnline,
    actionLoading,
    onToggleReveal,
    onInspectUser,
    onRequestAction,
  }) => (
    <tr>
      <td className="tabular-nums ca-muted-cell">{index}</td>
      <td>
        <span className="mono ca-profile-chip">{user.profileId || "—"}</span>
      </td>
      <td>
        <button
          type="button"
          className="ca-user-link-btn"
          onClick={() => onInspectUser(user)}
        >
          <span className="ca-avatar-badge">
            {(user.name || "P").charAt(0).toUpperCase()}
          </span>
          <strong>{user.name || "Unknown Player"}</strong>
        </button>
      </td>
      <td className="ca-email-cell">{user.email || "—"}</td>
      <td>
        <div className="ca-secret-cell">
          <span className="mono">
            {isRevealed ? user.userPassword || "—" : maskSecret(user.userPassword)}
          </span>
          {user.userPassword && (
            <button
              type="button"
              className="ca-icon-btn"
              onClick={() => onToggleReveal(user.id)}
              aria-label={isRevealed ? "Mask password" : "Reveal password"}
            >
              {isRevealed ? <IconEyeOff size={14} /> : <IconEye size={14} />}
            </button>
          )}
        </div>
      </td>
      <td>
        <span
          className={`tabular-nums ca-balance-chip ${
            user.balance > 0 ? "ca-balance-chip--positive" : ""
          }`}
        >
          {formatINR(user.balance)}
        </span>
      </td>
      <td className="ca-date-cell">{formatDate(user.createdAt)}</td>
      <td>
        <div className="ca-row-actions">
          <button
            type="button"
            className="btn-secondary ca-btn-sm"
            onClick={() => onInspectUser(user)}
          >
            Details
          </button>
          <button
            type="button"
            className="btn-secondary ca-btn-sm"
            onClick={() => onRequestAction("clear", user)}
            disabled={actionLoading || !isOnline}
            title="Clear approved deposit history"
          >
            Clear
          </button>
          <button
            type="button"
            className="btn-danger ca-btn-sm"
            onClick={() => onRequestAction("delete", user)}
            disabled={actionLoading || !isOnline}
            title="Delete player permanently"
          >
            Delete
          </button>
        </div>
      </td>
    </tr>
  )
);

const RegisterUsers = () => {
  const isOnline = useOnlineStatus();
  const [users, setUsers] = useState(() => usersMemoryCache || []);
  const [loading, setLoading] = useState(() => usersMemoryCache === null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState(null);
  const [pendingAction, setPendingAction] = useState(null);
  const [selectedUser, setSelectedUser] = useState(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const debouncedQuery = useDebounce(searchQuery, 200);
  const [page, setPage] = useState(1);
  const [revealedIds, setRevealedIds] = useState(() => new Set());

  const requestIdRef = useRef(0);
  const inFlightRef = useRef(false);
  const authFailedRef = useRef(false);

  useEffect(() => {
    return onAdminLogout(() => {
      usersMemoryCache = null;
    });
  }, []);

  const showToast = useCallback((message, type = "success") => {
    setToast({ message, type, id: Date.now() });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  const loadUsers = useCallback(async ({ silent = false, manual = false } = {}) => {
    if (navigator.onLine === false) {
      if (!silent) {
        setLoading(false);
        setError("Offline mode — reconnect to fetch player accounts.");
      }
      return;
    }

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

      if (requestId !== requestIdRef.current) return;
      authFailedRef.current = false;

      const list = mapUsers(res.data?.users);
      usersMemoryCache = list;

      setUsers((previous) =>
        JSON.stringify(previous) === JSON.stringify(list) ? previous : list
      );
      setError("");
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      const status = err.response?.status;
      if (status === 401 || status === 403) {
        authFailedRef.current = true;
      }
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
  }, []);

  useEffect(() => {
    loadUsers({ silent: usersMemoryCache !== null });
    return () => {
      requestIdRef.current += 1;
    };
  }, [loadUsers]);

  useVisibilityPolling(
    () => {
      if (!authFailedRef.current) {
        loadUsers({ silent: true });
      }
    },
    REFRESH_MS,
    isOnline
  );

  const toggleReveal = useCallback((id) => {
    setRevealedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const clearApprovedHistory = async (profileId) => {
    try {
      const res = await axios.delete(
        `${DEPOSIT_API_BASE}/api/admin/clear-approved/${profileId}`,
        getAdminAuthConfig()
      );

      if (res.data?.success) {
        showToast(
          `${res.data.cleared || 0} approved deposits cleared. Wallet balance unchanged.`,
          "success"
        );
        loadUsers({ silent: true });
      } else {
        showToast(
          res.data?.message || "Server returned an unsuccessful response.",
          "error"
        );
      }
    } catch (err) {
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

  const handleDelete = async (id) => {
    try {
      await axios.delete(
        `${API_BASE}/api/admin/users/${id}`,
        getAdminAuthConfig()
      );

      showToast("Player deleted successfully.", "success");
      setUsers((previous) => {
        const next = previous.filter((item) => item.id !== id);
        usersMemoryCache = next;
        return next;
      });
      if (selectedUser?.id === id) setSelectedUser(null);
      loadUsers({ silent: true });
    } catch (err) {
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

  const requestAction = useCallback((type, user) => {
    setPendingAction({ type, user });
  }, []);

  const executePendingAction = async () => {
    if (!pendingAction || actionLoading || !isOnline) return;

    const action = pendingAction;
    setPendingAction(null);
    setActionLoading(true);

    try {
      if (action.type === "clear") {
        await clearApprovedHistory(action.user.profileId);
      } else if (action.type === "delete") {
        await handleDelete(action.user.id);
      }
    } finally {
      setActionLoading(false);
    }
  };

  const filteredUsers = useMemo(() => {
    const q = debouncedQuery.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        String(u.name || "").toLowerCase().includes(q) ||
        String(u.profileId || "").toLowerCase().includes(q) ||
        String(u.email || "").toLowerCase().includes(q)
    );
  }, [users, debouncedQuery]);

  useEffect(() => {
    setPage(1);
  }, [debouncedQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedUsers = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredUsers.slice(start, start + PAGE_SIZE);
  }, [filteredUsers, safePage]);

  const isClearAction = pendingAction?.type === "clear";

  return (
    <div className="page ca-register-page">
      {toast && (
        <div
          className={`ca-toast ca-toast--${toast.type}`}
          role="status"
          key={toast.id}
        >
          {toast.message}
        </div>
      )}

      <div className="page-header">
        <div>
          <h2 className="page-title">Registered Players</h2>
          <p className="page-subtitle">
            Inspect player profiles, wallet balances, and manage registration records.
          </p>
        </div>

        <div className="page-header-actions">
          <div className="ca-badge ca-badge--neutral tabular-nums">
            <IconUsers size={14} />
            <span>{users.length} Total Players</span>
          </div>

          <button
            type="button"
            className="btn-refresh"
            onClick={() => loadUsers({ manual: true })}
            disabled={refreshing || loading || !isOnline}
          >
            <IconRefresh size={15} />
            <span>{refreshing || loading ? "Refreshing..." : "Refresh"}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          <IconAlert size={16} />
          <div style={{ flex: 1 }}>{error}</div>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              authFailedRef.current = false;
              loadUsers({ manual: true });
            }}
            disabled={!isOnline}
          >
            Retry
          </button>
        </div>
      )}

      <div className="ca-toolbar">
        <div className="ca-search-box">
          <span className="ca-search-icon">
            <IconSearch size={16} />
          </span>
          <input
            type="text"
            className="ca-search-input"
            placeholder="Search by username, profile ID, or email..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="Search registered players"
          />
          {searchQuery && (
            <button
              type="button"
              className="ca-search-clear"
              onClick={() => setSearchQuery("")}
              aria-label="Clear search"
            >
              <IconClose size={14} />
            </button>
          )}
        </div>

        <span className="ca-badge ca-badge--neutral tabular-nums">
          Showing {paginatedUsers.length} of {filteredUsers.length}
        </span>
      </div>

      {loading && users.length === 0 ? (
        <div className="ca-panel">
          <div className="ca-skeleton ca-skeleton-row" />
          <div className="ca-skeleton ca-skeleton-row" />
          <div className="ca-skeleton ca-skeleton-row" />
          <div className="ca-skeleton ca-skeleton-row" />
        </div>
      ) : (
        <div className="table-container">
          <table className="data-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Profile ID</th>
                <th>Player</th>
                <th>Email Address</th>
                <th>Password</th>
                <th>Balance</th>
                <th>Register Time</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {paginatedUsers.map((user, position) => (
                <UserRow
                  key={user.id}
                  user={user}
                  index={(safePage - 1) * PAGE_SIZE + position + 1}
                  isRevealed={revealedIds.has(user.id)}
                  isOnline={isOnline}
                  actionLoading={actionLoading}
                  onToggleReveal={toggleReveal}
                  onInspectUser={setSelectedUser}
                  onRequestAction={requestAction}
                />
              ))}

              {!loading && paginatedUsers.length === 0 && (
                <tr>
                  <td colSpan="8">
                    <div className="ca-empty-state">
                      <h4>No matching players found</h4>
                      <p>
                        {searchQuery
                          ? "Try adjusting your search query."
                          : "Registered players will appear here."}
                      </p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {filteredUsers.length > PAGE_SIZE && (
        <div className="ca-pagination">
          <span className="tabular-nums">
            Page {safePage} of {totalPages}
          </span>
          <div className="ca-pagination-controls">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={safePage <= 1}
            >
              Previous
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={safePage >= totalPages}
            >
              Next
            </button>
          </div>
        </div>
      )}

      {selectedUser && (
        <div
          className="ca-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Player Details"
          onClick={() => setSelectedUser(null)}
        >
          <div className="ca-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="ca-modal-header">
              <h3>Player Details</h3>
              <button
                type="button"
                className="ca-icon-btn"
                onClick={() => setSelectedUser(null)}
                aria-label="Close player details"
              >
                <IconClose size={16} />
              </button>
            </div>

            <div className="ca-user-detail-grid">
              <div>
                <span>Username</span>
                <strong>{selectedUser.name || "Unknown"}</strong>
              </div>
              <div>
                <span>Profile ID</span>
                <strong className="mono">{selectedUser.profileId || "—"}</strong>
              </div>
              <div>
                <span>Email</span>
                <strong>{selectedUser.email || "—"}</strong>
              </div>
              <div>
                <span>Wallet Balance</span>
                <strong className="tabular-nums">
                  {formatINR(selectedUser.balance)}
                </strong>
              </div>
              <div>
                <span>Registered</span>
                <strong>{formatDate(selectedUser.createdAt)}</strong>
              </div>
            </div>

            <div className="ca-modal-actions">
              {selectedUser.profileId && (
                <Link
                  to={`/user-bank-details/${encodeURIComponent(
                    selectedUser.profileId
                  )}`}
                  className="btn-secondary"
                  onClick={() => setSelectedUser(null)}
                >
                  <IconBank size={15} />
                  <span>Bank Details</span>
                </Link>
              )}
              <Link
                to="/security-management"
                className="btn-secondary"
                onClick={() => setSelectedUser(null)}
              >
                <IconShield size={15} />
                <span>Security &amp; Bans</span>
              </Link>
              <button
                type="button"
                className="btn-primary"
                onClick={() => setSelectedUser(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(pendingAction)}
        title={isClearAction ? "Clear Approved History?" : "Delete Player?"}
        message={
          pendingAction
            ? isClearAction
              ? `Clear approved deposit history for ${pendingAction.user.profileId}. Wallet balance will remain unchanged.`
              : `Permanently delete ${
                  pendingAction.user.name || "this player"
                } from the registration server. This cannot be undone.`
            : ""
        }
        confirmLabel={isClearAction ? "Clear History" : "Delete Player"}
        variant="danger"
        loading={actionLoading}
        onConfirm={executePendingAction}
        onCancel={() => !actionLoading && setPendingAction(null)}
      />
    </div>
  );
};

export default RegisterUsers;