import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import CardStat from "../components/CardStat";
import {
  IconAlert,
  IconClose,
  IconRefresh,
  IconSearch,
  IconSessions,
  IconShield,
  IconUsers,
} from "../components/Icons";
import { getAdminAuthApiBase, getAdminToken, logoutAdmin } from "../utils/auth";
import { useOnlineStatus } from "../utils/pwa";
import { formatIST, useDebounce } from "../utils/security";
import "./SecurityManagement.css";

const API_BASE =
  window.location.hostname === "localhost" ||
  window.location.hostname === "127.0.0.1"
    ? "http://localhost:5004/api/admin"
    : "https://bgmi-admin-dashboard-server-5004.onrender.com/api/admin";

const ADMIN_AUTH_API = `${getAdminAuthApiBase()}/admin`;

const PAGE_SIZE = 25;

function SecurityManagement() {
  const navigate = useNavigate();
  const isOnline = useOnlineStatus();

  const [users, setUsers] = useState([]);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 200);
  const [statusFilter, setStatusFilter] = useState("all");
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState("");
  const [sessionRevoking, setSessionRevoking] = useState(false);

  const [error, setError] = useState("");
  const [toast, setToast] = useState(null);

  const [expandedProfile, setExpandedProfile] = useState("");
  const [devicesByProfile, setDevicesByProfile] = useState({});
  const [deviceLoading, setDeviceLoading] = useState("");
  const [deviceActionLoading, setDeviceActionLoading] = useState("");

  const [dialog, setDialog] = useState(null);
  const [dialogReason, setDialogReason] = useState("");
  const [dialogPermanent, setDialogPermanent] = useState(false);
  const [dialogLoading, setDialogLoading] = useState(false);

  const showToast = (message, type = "success") => {
    setToast({ message, type, id: Date.now() });
  };

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(timer);
  }, [toast]);

  const apiRequest = useCallback(
    async (url, options = {}) => {
      const token = getAdminToken();
      if (!token) {
        logoutAdmin(navigate);
        throw new Error("Admin token not found. Please login again.");
      }

      const response = await fetch(`${API_BASE}${url}`, {
        ...options,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          ...options.headers,
        },
      });

      const data = await response.json().catch(() => ({}));

      if (response.status === 401 || response.status === 403) {
        logoutAdmin(navigate);
        throw new Error("Admin authentication failed. Please login again.");
      }

      if (!response.ok || data.success === false) {
        throw new Error(data.message || data.error || "Request failed.");
      }

      return data;
    },
    [navigate]
  );

  const loadUsers = useCallback(async () => {
    if (navigator.onLine === false) {
      setError("Offline mode — reconnect to load player security records.");
      return;
    }

    setLoading(true);
    setError("");

    try {
      const data = await apiRequest("/users");
      if (!Array.isArray(data.users)) {
        throw new Error("Invalid users response from server.");
      }
      setUsers(data.users);
    } catch (err) {
      setError(err.message || "Unable to load players.");
    } finally {
      setLoading(false);
    }
  }, [apiRequest]);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  const loadPlayerDevices = async (profileId) => {
    if (!profileId || !isOnline) return;

    setDeviceLoading(profileId);
    setError("");

    try {
      const data = await apiRequest(
        `/users/${encodeURIComponent(profileId)}/devices`
      );
      if (!Array.isArray(data.devices)) {
        throw new Error("Invalid devices response from server.");
      }
      setDevicesByProfile((previous) => ({
        ...previous,
        [profileId]: data.devices,
      }));
    } catch (err) {
      setError(err.message || "Unable to load player devices.");
    } finally {
      setDeviceLoading("");
    }
  };

  const toggleDevices = async (profileId) => {
    if (!profileId) return;
    if (expandedProfile === profileId) {
      setExpandedProfile("");
      return;
    }
    setExpandedProfile(profileId);
    setDialog(null);
    await loadPlayerDevices(profileId);
  };

  const closeDialog = () => {
    if (dialogLoading) return;
    setDialog(null);
    setDialogReason("");
    setDialogPermanent(false);
  };

  const openDialog = (type, payload = {}) => {
    if (!isOnline) {
      showToast("Offline mode — connect to execute security actions.", "error");
      return;
    }
    setError("");
    setDialogReason("");
    setDialogPermanent(false);
    setDialog({ type, ...payload });
  };

  const revokeAllAdminSessions = async () => {
    if (!isOnline) return;
    const token = getAdminToken();
    if (!token) {
      logoutAdmin(navigate);
      return;
    }

    setSessionRevoking(true);
    setError("");

    try {
      const response = await fetch(`${ADMIN_AUTH_API}/logout-all`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.success === false) {
        throw new Error(data.message || "Unable to revoke admin sessions.");
      }

      logoutAdmin(navigate);
    } catch (err) {
      setError(err.message || "Session revocation failed.");
    } finally {
      setSessionRevoking(false);
    }
  };

  const submitDeviceBan = async (user, device) => {
    const profileId = user.profile_id;
    if (!profileId || !device.installation_id) {
      setError("Player ID or installation ID is missing.");
      return;
    }

    const reason = dialogReason.trim();
    if (!reason) {
      setError("Device ban reason is required.");
      return;
    }

    const permanent = dialogPermanent === true;

    setDeviceActionLoading(device.installation_id);
    setDialogLoading(true);
    setError("");

    try {
      const data = await apiRequest("/devices/ban", {
        method: "POST",
        body: JSON.stringify({
          profile_id: profileId,
          installation_id: device.installation_id,
          reason,
          is_permanent: permanent,
        }),
      });

      showToast(
        data.message ||
          (permanent
            ? "Device permanently banned successfully."
            : "Device banned for 30 days successfully."),
        "success"
      );

      setDialog(null);
      setDialogReason("");
      setDialogPermanent(false);

      await loadPlayerDevices(profileId);
    } catch (err) {
      setError(err.message || "Unable to ban device.");
    } finally {
      setDeviceActionLoading("");
      setDialogLoading(false);
    }
  };

  const unbanDevice = async (user, device) => {
    if (!device.ban_id) {
      setError("Device ban ID is missing.");
      return;
    }

    setDeviceActionLoading(device.installation_id);
    setDialogLoading(true);
    setError("");

    try {
      const data = await apiRequest(
        `/devices/${encodeURIComponent(device.ban_id)}`,
        { method: "DELETE" }
      );

      showToast(data.message || "Device unbanned successfully.", "success");
      setDialog(null);
      await loadPlayerDevices(user.profile_id);
    } catch (err) {
      setError(err.message || "Unable to unban device.");
    } finally {
      setDeviceActionLoading("");
      setDialogLoading(false);
    }
  };

  const performAction = async (user, action) => {
    const profileId = user.profile_id;
    if (!profileId) {
      setError("Player Profile ID is missing.");
      return;
    }

    const reason = dialogReason.trim();
    if ((action === "suspend" || action === "ban") && !reason) {
      setError(
        action === "suspend"
          ? "Suspension reason is required."
          : "Permanent ban reason is required."
      );
      return;
    }

    const endpoint =
      action === "suspend"
        ? `/users/${encodeURIComponent(profileId)}/suspend`
        : action === "unsuspend"
        ? `/users/${encodeURIComponent(profileId)}/unsuspend`
        : `/users/${encodeURIComponent(profileId)}/ban`;

    setActionLoading(`${profileId}-${action}`);
    setDialogLoading(true);
    setError("");

    try {
      const data = await apiRequest(endpoint, {
        method: "POST",
        body: JSON.stringify({
          reason:
            action === "unsuspend" ? "Account reactivated by admin" : reason,
        }),
      });

      showToast(
        data.message || `Player ${action} action completed successfully.`,
        "success"
      );

      setDialog(null);
      setDialogReason("");

      await loadUsers();
      if (devicesByProfile[profileId]) {
        await loadPlayerDevices(profileId);
      }
    } catch (err) {
      setError(err.message || "Security action failed.");
    } finally {
      setActionLoading("");
      setDialogLoading(false);
    }
  };

  const executeDialog = async () => {
    if (!dialog || dialogLoading || !isOnline) return;

    if (dialog.type === "revoke") {
      setDialog(null);
      await revokeAllAdminSessions();
      return;
    }

    if (
      dialog.type === "suspend" ||
      dialog.type === "ban" ||
      dialog.type === "unsuspend"
    ) {
      await performAction(dialog.user, dialog.type);
      return;
    }

    if (dialog.type === "device-ban") {
      await submitDeviceBan(dialog.user, dialog.device);
      return;
    }

    if (dialog.type === "device-unban") {
      await unbanDevice(dialog.user, dialog.device);
    }
  };

  const filteredUsers = useMemo(() => {
    const query = debouncedSearch.trim().toLowerCase();
    return users.filter((user) => {
      const matchesSearch =
        !query ||
        String(user.username || "").toLowerCase().includes(query) ||
        String(user.profile_id || "").toLowerCase().includes(query) ||
        String(user.email || "").toLowerCase().includes(query);

      const status = String(user.account_status || "active").toLowerCase();
      const matchesStatus = statusFilter === "all" || status === statusFilter;

      return matchesSearch && matchesStatus;
    });
  }, [users, debouncedSearch, statusFilter]);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedUsers = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredUsers.slice(start, start + PAGE_SIZE);
  }, [filteredUsers, safePage]);

  const activeCount = users.filter(
    (u) => String(u.account_status || "active").toLowerCase() === "active"
  ).length;
  const suspendedCount = users.filter(
    (u) => String(u.account_status || "").toLowerCase() === "suspended"
  ).length;
  const bannedCount = users.filter(
    (u) => String(u.account_status || "").toLowerCase() === "banned"
  ).length;

  const getStatus = (user) =>
    String(user.account_status || "active").toLowerCase();

  const getDeviceStatus = (device) => {
    if (!device.is_banned) return "ACTIVE";
    if (device.is_permanent) return "PERMANENTLY BANNED";
    if (
      device.expires_at &&
      new Date(device.expires_at).getTime() <= Date.now()
    ) {
      return "EXPIRED";
    }
    return "SUSPENDED";
  };

  const dialogTitle = {
    revoke: "Revoke All Admin Sessions?",
    suspend: "Suspend Player Account?",
    ban: "Permanently Ban Player?",
    unsuspend: "Reactivate Player Account?",
    "device-ban": "Ban Registered Device?",
    "device-unban": "Unban Registered Device?",
  };

  const dialogDescription = {
    revoke:
      "Every active admin login session will be invalidated immediately. All administrators will have to sign in again.",
    suspend:
      "The selected player will be suspended for 30 days. Enter a clear moderation reason.",
    ban:
      "This issues a permanent account ban. Permanent account bans cannot be reversed from this screen.",
    unsuspend: "This player account will be restored to active status.",
    "device-ban":
      "Choose a 30-day or permanent hardware installation ban and enter a reason.",
    "device-unban":
      "This installation ID will be allowed to authenticate again.",
  };

  const dialogNeedsReason =
    dialog?.type === "suspend" ||
    dialog?.type === "ban" ||
    dialog?.type === "device-ban";

  return (
    <div className="page ca-sec-page">
      {toast && (
        <div
          className={`ca-toast ${
            toast.type === "error" ? "ca-toast--error" : "ca-toast--success"
          }`}
          role={toast.type === "error" ? "alert" : "status"}
        >
          {toast.message}
        </div>
      )}

      <div className="page-header">
        <div>
          <h2 className="page-title">Security &amp; Anti-Cheat Center</h2>
          <p className="page-subtitle">
            Enforce player account suspensions, installation ID bans, and emergency admin token revocation.
          </p>
        </div>

        <button
          type="button"
          className="btn-refresh"
          onClick={loadUsers}
          disabled={loading || !isOnline}
        >
          <IconRefresh size={15} />
          <span>{loading ? "Refreshing..." : "Refresh"}</span>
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

      <section className="ca-panel ca-sec-session-banner">
        <div className="ca-sec-session-copy">
          <div className="ca-sec-session-head">
            <IconSessions size={18} />
            <h3>Emergency Admin Session Lock</h3>
          </div>
          <p className="page-subtitle">
            Revoke all active administrator JWT sessions across all devices if credentials may be compromised.
          </p>
        </div>
        <button
          type="button"
          className="btn-danger"
          onClick={() => openDialog("revoke")}
          disabled={sessionRevoking || !isOnline}
        >
          {sessionRevoking ? "Revoking..." : "Revoke All Sessions"}
        </button>
      </section>

      <div className="stat-grid">
        <CardStat
          label="Total Players"
          value={users.length}
          subtitle="Registered player profiles"
          accent="crimson"
          icon={IconUsers}
        />
        <CardStat
          label="Active Standing"
          value={activeCount}
          subtitle="Verified accounts"
          accent="green"
          icon={IconShield}
        />
        <CardStat
          label="Suspended"
          value={suspendedCount}
          subtitle="30-day restriction"
          accent="amber"
          icon={IconAlert}
        />
        <CardStat
          label="Permanently Banned"
          value={bannedCount}
          subtitle="Blocked accounts"
          accent="crimson"
          icon={IconShield}
        />
      </div>

      <div className="ca-toolbar">
        <div className="ca-search-box">
          <span className="ca-search-icon">
            <IconSearch size={16} />
          </span>
          <input
            type="text"
            className="ca-search-input"
            placeholder="Search username, Profile ID, or email..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search security directory"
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

        <select
          className="ca-select ca-sec-filter-select"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter players by status"
        >
          <option value="all">All Statuses</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
          <option value="banned">Banned</option>
        </select>
      </div>

      {loading && users.length === 0 ? (
        <div className="ca-panel">
          <div className="ca-skeleton ca-skeleton-row" />
          <div className="ca-skeleton ca-skeleton-row" />
          <div className="ca-skeleton ca-skeleton-row" />
        </div>
      ) : (
        <div className="table-container">
          <table className="data-table ca-sec-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Player</th>
                <th>Profile ID</th>
                <th>Email</th>
                <th>Status</th>
                <th>Suspension Expiry</th>
                <th>Reason</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {paginatedUsers.length === 0 ? (
                <tr>
                  <td colSpan="8">
                    <div className="ca-empty-state">
                      <h4>No Player Records Found</h4>
                      <p>Try adjusting your search query or account status filter.</p>
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedUsers.map((user, index) => {
                  const status = getStatus(user);
                  const isSuspended = status === "suspended";
                  const isBanned = status === "banned";
                  const profileId = user.profile_id;
                  const isExpanded = expandedProfile === profileId;
                  const devices = devicesByProfile[profileId] || [];
                  const rowNum = (safePage - 1) * PAGE_SIZE + index + 1;

                  const badgeTone =
                    status === "active"
                      ? "ca-badge--success"
                      : isSuspended
                      ? "ca-badge--warning"
                      : "ca-badge--danger";

                  return (
                    <React.Fragment key={profileId || user.id}>
                      <tr>
                        <td className="mono tabular-nums">{rowNum}</td>
                        <td>
                          <strong>{user.username || "Unknown"}</strong>
                        </td>
                        <td>
                          <span className="mono ca-sec-id">
                            {profileId || "—"}
                          </span>
                        </td>
                        <td>{user.email || "—"}</td>
                        <td>
                          <span className={`ca-badge ${badgeTone}`}>
                            {status}
                          </span>
                        </td>
                        <td className="tabular-nums">
                          {isSuspended ? formatIST(user.suspended_until) : "—"}
                        </td>
                        <td>{user.suspension_reason || "—"}</td>
                        <td>
                          <div className="ca-sec-actions">
                            <button
                              type="button"
                              className="btn-secondary ca-sec-sm-btn"
                              onClick={() => toggleDevices(profileId)}
                              disabled={
                                !profileId ||
                                deviceLoading === profileId ||
                                !isOnline
                              }
                            >
                              {deviceLoading === profileId
                                ? "Loading..."
                                : isExpanded
                                ? "Hide Devices"
                                : "Devices"}
                            </button>

                            {status === "active" && (
                              <>
                                <button
                                  type="button"
                                  className="btn-secondary ca-sec-sm-btn"
                                  disabled={Boolean(actionLoading) || !isOnline}
                                  onClick={() => openDialog("suspend", { user })}
                                >
                                  Suspend
                                </button>
                                <button
                                  type="button"
                                  className="btn-danger ca-sec-sm-btn"
                                  disabled={Boolean(actionLoading) || !isOnline}
                                  onClick={() => openDialog("ban", { user })}
                                >
                                  Ban
                                </button>
                              </>
                            )}

                            {isSuspended && (
                              <>
                                <button
                                  type="button"
                                  className="btn-success ca-sec-sm-btn"
                                  disabled={Boolean(actionLoading) || !isOnline}
                                  onClick={() =>
                                    openDialog("unsuspend", { user })
                                  }
                                >
                                  Unsuspend
                                </button>
                                <button
                                  type="button"
                                  className="btn-danger ca-sec-sm-btn"
                                  disabled={Boolean(actionLoading) || !isOnline}
                                  onClick={() => openDialog("ban", { user })}
                                >
                                  Ban
                                </button>
                              </>
                            )}

                            {isBanned && (
                              <span className="ca-badge ca-badge--neutral">
                                Locked
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="ca-sec-device-row">
                          <td colSpan="8">
                            <div className="ca-sec-device-panel">
                              <div className="ca-sec-device-head">
                                <strong>
                                  Registered Devices —{" "}
                                  {user.username || profileId}
                                </strong>
                                <span className="ca-badge ca-badge--neutral tabular-nums">
                                  {devices.length}{" "}
                                  {devices.length === 1 ? "Device" : "Devices"}
                                </span>
                              </div>

                              {deviceLoading === profileId ? (
                                <div className="ca-skeleton ca-skeleton-row" />
                              ) : devices.length === 0 ? (
                                <p className="page-subtitle">
                                  No registered devices found for this player.
                                </p>
                              ) : (
                                <div className="ca-sec-device-grid">
                                  {devices.map((device) => {
                                    const deviceStatus = getDeviceStatus(device);
                                    const isDeviceBanned =
                                      device.is_banned === true;
                                    const busy =
                                      deviceActionLoading ===
                                      device.installation_id;

                                    return (
                                      <article
                                        className="ca-sec-device-card"
                                        key={device.id || device.installation_id}
                                      >
                                        <div className="ca-sec-device-top">
                                          <strong>
                                            {device.device_name ||
                                              "Unknown Device"}
                                          </strong>
                                          <span
                                            className={`ca-badge ${
                                              isDeviceBanned
                                                ? "ca-badge--danger"
                                                : "ca-badge--success"
                                            }`}
                                          >
                                            {deviceStatus}
                                          </span>
                                        </div>

                                        <div className="ca-sec-device-meta">
                                          <div>
                                            <span>Browser / OS</span>
                                            <strong>
                                              {device.browser_name || "Unknown"}{" "}
                                              ·{" "}
                                              {device.operating_system ||
                                                "Unknown"}
                                            </strong>
                                          </div>
                                          <div>
                                            <span>Last IP / Seen</span>
                                            <strong className="mono tabular-nums">
                                              {device.last_ip || "—"} ·{" "}
                                              {formatIST(device.last_seen)}
                                            </strong>
                                          </div>
                                          <div>
                                            <span>Installation ID</span>
                                            <strong className="mono">
                                              {device.installation_id || "—"}
                                            </strong>
                                          </div>
                                          {isDeviceBanned && (
                                            <div>
                                              <span>Ban Info</span>
                                              <strong>
                                                {device.is_permanent
                                                  ? "Permanent"
                                                  : formatIST(
                                                      device.expires_at
                                                    )}{" "}
                                                — {device.ban_reason || "—"}
                                              </strong>
                                            </div>
                                          )}
                                        </div>

                                        <div className="ca-sec-device-actions">
                                          {!isDeviceBanned ? (
                                            <button
                                              type="button"
                                              className="btn-danger ca-sec-sm-btn"
                                              disabled={
                                                Boolean(deviceActionLoading) ||
                                                !isOnline
                                              }
                                              onClick={() =>
                                                openDialog("device-ban", {
                                                  user,
                                                  device,
                                                })
                                              }
                                            >
                                              Ban Device
                                            </button>
                                          ) : (
                                            <button
                                              type="button"
                                              className="btn-success ca-sec-sm-btn"
                                              disabled={
                                                Boolean(deviceActionLoading) ||
                                                !isOnline
                                              }
                                              onClick={() =>
                                                openDialog("device-unban", {
                                                  user,
                                                  device,
                                                })
                                              }
                                            >
                                              {busy
                                                ? "Please wait..."
                                                : "Unban Device"}
                                            </button>
                                          )}
                                        </div>
                                      </article>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {filteredUsers.length > PAGE_SIZE && (
        <div className="ca-pagination">
          <span className="tabular-nums">
            Page {safePage} of {totalPages} ({filteredUsers.length} players)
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

      {dialog && (
        <div
          className="ca-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="security-modal-title"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeDialog();
          }}
        >
          <div className="ca-modal-card">
            <div className="ca-modal-header">
              <h3 id="security-modal-title">{dialogTitle[dialog.type]}</h3>
              <button
                type="button"
                className="ca-icon-btn"
                onClick={closeDialog}
                disabled={dialogLoading}
                aria-label="Close modal"
              >
                <IconClose size={16} />
              </button>
            </div>

            <p className="ca-modal-body">{dialogDescription[dialog.type]}</p>

            {dialog.user && (
              <div className="ca-sec-modal-box">
                <span>Selected Player</span>
                <strong>
                  {dialog.user.username || dialog.user.profile_id}
                </strong>
                <small className="mono">{dialog.user.profile_id}</small>
              </div>
            )}

            {dialog.device && (
              <div className="ca-sec-modal-box">
                <span>Selected Device</span>
                <strong>{dialog.device.device_name || "Unknown Device"}</strong>
                <small className="mono">
                  {dialog.device.installation_id || "No installation ID"}
                </small>
              </div>
            )}

            {dialogNeedsReason && (
              <div className="ca-sec-field">
                <label htmlFor="security-action-reason">Reason *</label>
                <textarea
                  id="security-action-reason"
                  className="ca-textarea"
                  rows="3"
                  value={dialogReason}
                  onChange={(event) => setDialogReason(event.target.value)}
                  placeholder="Enter a clear reason for this moderation action..."
                />
              </div>
            )}

            {dialog.type === "device-ban" && (
              <div className="ca-sec-field">
                <label htmlFor="security-device-duration">Ban Duration</label>
                <select
                  id="security-device-duration"
                  className="ca-select"
                  value={dialogPermanent ? "permanent" : "30days"}
                  onChange={(event) =>
                    setDialogPermanent(event.target.value === "permanent")
                  }
                >
                  <option value="30days">Ban for 30 Days</option>
                  <option value="permanent">Permanent Ban</option>
                </select>
              </div>
            )}

            <div className="ca-modal-actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={closeDialog}
                disabled={dialogLoading}
              >
                Cancel
              </button>
              <button
                type="button"
                className={
                  dialog.type === "unsuspend" || dialog.type === "device-unban"
                    ? "btn-primary"
                    : "btn-danger"
                }
                onClick={executeDialog}
                disabled={
                  dialogLoading ||
                  !isOnline ||
                  (dialogNeedsReason && !dialogReason.trim())
                }
              >
                {dialogLoading
                  ? "Processing..."
                  : dialog.type === "revoke"
                  ? "Revoke All Sessions"
                  : dialog.type === "suspend"
                  ? "Confirm Suspension"
                  : dialog.type === "ban"
                  ? "Confirm Permanent Ban"
                  : dialog.type === "unsuspend"
                  ? "Reactivate Account"
                  : dialog.type === "device-ban"
                  ? "Confirm Device Ban"
                  : "Confirm Device Unban"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default SecurityManagement;
