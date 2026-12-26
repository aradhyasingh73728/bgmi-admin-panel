import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import CardStat from "../components/CardStat";
import ConfirmModal from "../components/ConfirmModal";
import {
  IconAlert,
  IconClose,
  IconRefresh,
  IconSearch,
  IconSessions,
  IconShield,
} from "../components/Icons";
import { getAdminToken, logoutAdmin } from "../utils/auth";
import { useOnlineStatus } from "../utils/pwa";
import { formatIST, useDebounce } from "../utils/security";
import "./AdminSessionManagement.css";

const API_BASE =
  window.location.hostname === "localhost" ||
  window.location.hostname === "127.0.0.1"
    ? "http://localhost:5004/api/admin"
    : "https://bgmi-admin-dashboard-server-5004.onrender.com/api/admin";

function AdminSessionManagement() {
  const navigate = useNavigate();
  const isOnline = useOnlineStatus();

  const [sessions, setSessions] = useState([]);
  const [currentSessionId, setCurrentSessionId] = useState(null);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 200);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [revokingId, setRevokingId] = useState(null);

  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [selectedSession, setSelectedSession] = useState(null);

  const fetchSessions = useCallback(
    async (isRefresh = false) => {
      if (navigator.onLine === false) {
        setLoading(false);
        setRefreshing(false);
        setError("Offline mode — reconnect to load active admin sessions.");
        return;
      }

      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError("");

      try {
        const token = getAdminToken();
        if (!token) {
          logoutAdmin(navigate);
          throw new Error(
            "Admin authentication token not found. Please login again."
          );
        }

        const response = await fetch(`${API_BASE}/sessions`, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
        });

        const data = await response.json();

        if (response.status === 401 || response.status === 403) {
          logoutAdmin(navigate);
          throw new Error("Admin session expired. Please login again.");
        }

        if (!response.ok || data.success !== true) {
          throw new Error(data.message || "Unable to fetch admin sessions.");
        }

        setSessions(Array.isArray(data.sessions) ? data.sessions : []);
        setCurrentSessionId(data.currentSessionId || null);
      } catch (err) {
        setError(err.message || "Unable to load admin sessions.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [navigate]
  );

  useEffect(() => {
    fetchSessions();
  }, [fetchSessions]);

  const revokeSession = async () => {
    if (!selectedSession || revokingId !== null || !isOnline) return;

    const sessionId = selectedSession.id;
    setRevokingId(sessionId);
    setError("");
    setSuccess("");

    try {
      const token = getAdminToken();
      if (!token) {
        logoutAdmin(navigate);
        throw new Error("Admin token not found. Please login again.");
      }

      const response = await fetch(
        `${API_BASE}/sessions/${encodeURIComponent(sessionId)}/revoke`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
        }
      );

      const data = await response.json();

      if (response.status === 401 || response.status === 403) {
        logoutAdmin(navigate);
        return;
      }

      if (!response.ok || data.success !== true) {
        throw new Error(data.message || "Failed to revoke this session.");
      }

      setSuccess("Selected device session has been revoked successfully.");
      setSelectedSession(null);
      await fetchSessions(true);
    } catch (err) {
      setError(err.message || "Unable to revoke session.");
    } finally {
      setRevokingId(null);
    }
  };

  const isCurrentSession = useCallback(
    (session) =>
      currentSessionId && String(session.id) === String(currentSessionId),
    [currentSessionId]
  );

  const activeSessions = useMemo(
    () => sessions.filter((session) => session.is_revoked !== true),
    [sessions]
  );

  const revokedSessions = useMemo(
    () => sessions.filter((session) => session.is_revoked === true),
    [sessions]
  );

  const filteredSessions = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return sessions.filter((session) => {
      const isRevoked = session.is_revoked === true;
      if (filter === "active" && isRevoked) return false;
      if (filter === "revoked" && !isRevoked) return false;

      if (!q) return true;
      return (
        String(session.device_name || "").toLowerCase().includes(q) ||
        String(session.user_agent || "").toLowerCase().includes(q) ||
        String(session.ip_address || "").toLowerCase().includes(q)
      );
    });
  }, [sessions, filter, debouncedSearch]);

  return (
    <div className="page ca-sess-page">
      <div className="page-header">
        <div>
          <h2 className="page-title">Admin Sessions</h2>
          <p className="page-subtitle">
            Inspect active administrator logins and revoke suspicious device sessions in real time.
          </p>
        </div>

        <button
          type="button"
          className="btn-refresh"
          onClick={() => fetchSessions(true)}
          disabled={refreshing || !isOnline}
        >
          <IconRefresh size={15} />
          <span>{refreshing ? "Refreshing..." : "Refresh Sessions"}</span>
        </button>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          <IconAlert size={16} />
          <div style={{ flex: 1 }}>{error}</div>
          <button
            type="button"
            className="ca-icon-btn"
            onClick={() => setError("")}
            aria-label="Dismiss error"
          >
            <IconClose size={14} />
          </button>
        </div>
      )}

      {success && (
        <div className="alert alert-success" role="status">
          <div style={{ flex: 1 }}>{success}</div>
          <button
            type="button"
            className="ca-icon-btn"
            onClick={() => setSuccess("")}
            aria-label="Dismiss success"
          >
            <IconClose size={14} />
          </button>
        </div>
      )}

      <div className="stat-grid">
        <CardStat
          label="Total Sessions"
          value={sessions.length}
          subtitle="All recorded admin logins"
          accent="crimson"
          icon={IconSessions}
        />
        <CardStat
          label="Active Sessions"
          value={activeSessions.length}
          subtitle="Currently authorized"
          accent="green"
          icon={IconShield}
        />
        <CardStat
          label="Revoked Sessions"
          value={revokedSessions.length}
          subtitle="Access blocked"
          accent="amber"
          icon={IconAlert}
        />
      </div>

      <div className="ca-toolbar">
        <div className="ca-tabs" role="tablist" aria-label="Session status">
          {[
            ["all", "All", sessions.length],
            ["active", "Active", activeSessions.length],
            ["revoked", "Revoked", revokedSessions.length],
          ].map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={filter === key}
              className={`ca-tab ${filter === key ? "active" : ""}`}
              onClick={() => setFilter(key)}
            >
              <span>{label}</span>
              <span className="ca-tab-count">{count}</span>
            </button>
          ))}
        </div>

        <div className="ca-search-box">
          <span className="ca-search-icon">
            <IconSearch size={16} />
          </span>
          <input
            type="search"
            className="ca-search-input"
            placeholder="Search device, browser, or IP..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search sessions"
          />
          {search && (
            <button
              type="button"
              className="ca-search-clear"
              onClick={() => setSearch("")}
              aria-label="Clear search"
            >
              <IconClose size={14} />
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="ca-panel">
          <div className="ca-skeleton ca-skeleton-row" />
          <div className="ca-skeleton ca-skeleton-row" />
          <div className="ca-skeleton ca-skeleton-row" />
        </div>
      ) : (
        <div className="table-container">
          <table className="data-table ca-sess-table">
            <thead>
              <tr>
                <th>Device &amp; User Agent</th>
                <th>IP Address</th>
                <th>Login Time (IST)</th>
                <th>Last Activity (IST)</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredSessions.length === 0 ? (
                <tr>
                  <td colSpan="6">
                    <div className="ca-empty-state">
                      <h4>No Sessions Found</h4>
                      <p>No admin sessions match your current filter.</p>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredSessions.map((session) => {
                  const current = isCurrentSession(session);
                  const revoked = session.is_revoked === true;

                  return (
                    <tr key={session.id}>
                      <td>
                        <div className="ca-sess-device">
                          <div className="ca-sess-device-top">
                            <strong>
                              {session.device_name || "Unknown Device"}
                            </strong>
                            {current && (
                              <span className="ca-badge ca-badge--success">
                                Current Session
                              </span>
                            )}
                          </div>
                          <small>
                            {session.user_agent || "Unknown Browser"}
                          </small>
                        </div>
                      </td>

                      <td className="mono">
                        {session.ip_address || "Not available"}
                      </td>
                      <td className="tabular-nums">
                        {formatIST(session.created_at)}
                      </td>
                      <td className="tabular-nums">
                        {formatIST(session.last_activity_at)}
                      </td>
                      <td>
                        <span
                          className={`ca-badge ${
                            revoked ? "ca-badge--danger" : "ca-badge--success"
                          }`}
                        >
                          {revoked ? "Revoked" : "Active"}
                        </span>
                      </td>
                      <td>
                        {current ? (
                          <span className="ca-badge ca-badge--neutral">
                            Active Here
                          </span>
                        ) : revoked ? (
                          <span className="ca-sess-revoked-note">
                            Revoked
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="btn-danger ca-sess-sm-btn"
                            onClick={() => {
                              setError("");
                              setSuccess("");
                              setSelectedSession(session);
                            }}
                            disabled={revokingId !== null || !isOnline}
                          >
                            Revoke
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmModal
        open={Boolean(selectedSession)}
        title="Revoke Device Session?"
        message={`Log out "${
          selectedSession?.device_name || "Unknown Device"
        }" (${selectedSession?.ip_address || "IP unavailable"})? This session will immediately lose access to protected admin APIs.`}
        confirmLabel="Revoke Session"
        variant="danger"
        loading={revokingId !== null}
        onConfirm={revokeSession}
        onCancel={() => revokingId === null && setSelectedSession(null)}
      />
    </div>
  );
}

export default AdminSessionManagement;
