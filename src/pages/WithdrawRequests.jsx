import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import CardStat from "../components/CardStat";
import {
  IconAlert,
  IconBank,
  IconClose,
  IconRefresh,
  IconSearch,
  IconWithdraw,
} from "../components/Icons";
import { useOnlineStatus } from "../utils/pwa";
import { formatINR, useDebounce } from "../utils/security";
import "./WithdrawRequests.css";

const PRIMARY_API =
  window.location.hostname === "localhost" ||
  window.location.hostname === "127.0.0.1"
    ? "http://localhost:5003"
    : "https://withdraw-server-3.onrender.com";

const BACKUP_API =
  window.location.hostname === "localhost" ||
  window.location.hostname === "127.0.0.1"
    ? "http://localhost:5002"
    : "https://deposit-and-join-tournament-server-5002.onrender.com";

const PAGE_SIZE = 20;

const getFriendlyError = (status, fallback) => {
  if (status === 401 || status === 403) {
    return "You are not authorized to perform this action. Please check your admin session.";
  }
  if (status === 404) return "The requested withdrawal was not found.";
  if (status === 409) {
    return "This withdrawal has already been processed. The list has been refreshed.";
  }
  if (status >= 500) {
    return "The server is temporarily unavailable. Please try again.";
  }
  return fallback;
};

const formatIndianDate = (dateString) => {
  if (!dateString) return "—";
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return String(dateString);

  return date.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
};

const WithdrawRequests = () => {
  const isOnline = useOnlineStatus();
  const [withdraws, setWithdraws] = useState([]);
  const [filter, setFilter] = useState("pending");
  const [searchQuery, setSearchQuery] = useState("");
  const debouncedQuery = useDebounce(searchQuery, 200);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(null);
  const [processingId, setProcessingId] = useState(null);
  const [modal, setModal] = useState(null);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const requestWithFallback = useCallback(async (path, options = {}) => {
    let primaryResponse;

    try {
      primaryResponse = await fetch(`${PRIMARY_API}${path}`, {
        cache: "no-store",
        ...options,
      });
    } catch {
      primaryResponse = null;
    }

    if (primaryResponse?.ok) return primaryResponse;

    try {
      const backupResponse = await fetch(`${BACKUP_API}${path}`, {
        cache: "no-store",
        ...options,
      });
      return backupResponse;
    } catch {
      if (primaryResponse) return primaryResponse;
      throw new Error("Unable to connect to the withdrawal servers.");
    }
  }, []);

  const fetchWithdraws = useCallback(
    async (showLoader = true) => {
      if (navigator.onLine === false) {
        if (showLoader) setLoading(false);
        setError("Offline mode — reconnect to load withdrawal requests.");
        return;
      }

      try {
        if (showLoader) setLoading(true);
        setError("");

        const response = await requestWithFallback(
          "/api/admin/withdraw-requests",
          { method: "GET" }
        );

        if (!response.ok) {
          throw new Error(
            getFriendlyError(
              response.status,
              "Unable to load withdrawal requests."
            )
          );
        }

        const data = await response.json();
        setWithdraws(Array.isArray(data?.withdraws) ? data.withdraws : []);
      } catch (err) {
        setError(
          err.message && err.message !== "Failed to fetch"
            ? err.message
            : "Unable to connect to the server. Please check your connection."
        );
      } finally {
        if (showLoader) setLoading(false);
      }
    },
    [requestWithFallback]
  );

  useEffect(() => {
    fetchWithdraws();
  }, [fetchWithdraws]);

  const openStatusModal = (withdraw, status) => {
    if (!isOnline) {
      setNotice({
        type: "error",
        message: "Offline mode — connect to approve or reject payouts.",
      });
      return;
    }
    setModal({ type: "status", withdraw, status });
  };

  const openDeleteModal = (withdraw) => {
    if (!isOnline) {
      setNotice({
        type: "error",
        message: "Offline mode — connect to delete withdrawal records.",
      });
      return;
    }
    setModal({ type: "delete", withdraw });
  };

  const closeModal = () => {
    if (processingId !== null) return;
    setModal(null);
  };

  const updateStatus = async () => {
    if (!modal || modal.type !== "status" || processingId !== null || !isOnline) {
      return;
    }

    const { withdraw, status } = modal;
    const withdrawId = withdraw.withdraw_id;

    try {
      setProcessingId(withdrawId);
      setNotice(null);

      const response = await requestWithFallback(
        `/api/admin/withdraw-status/${encodeURIComponent(withdrawId)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status }),
        }
      );

      let data = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }

      if (response.ok && data?.success !== false) {
        setModal(null);
        setNotice({
          type: "success",
          message:
            status === "approved"
              ? "Withdrawal approved successfully."
              : "Withdrawal rejected successfully.",
        });
        await fetchWithdraws(false);
      } else {
        if (response.status === 409) await fetchWithdraws(false);
        setNotice({
          type: "error",
          message: getFriendlyError(
            response.status,
            "Unable to update this withdrawal. Please try again."
          ),
        });
      }
    } catch {
      setNotice({
        type: "error",
        message: "Network error. Unable to update the withdrawal.",
      });
    } finally {
      setProcessingId(null);
    }
  };

  const deleteWithdraw = async () => {
    if (!modal || modal.type !== "delete" || processingId !== null || !isOnline) {
      return;
    }

    const withdrawId = modal.withdraw.withdraw_id;

    try {
      setProcessingId(withdrawId);
      setNotice(null);

      const response = await requestWithFallback(
        `/api/admin/withdraw/${encodeURIComponent(withdrawId)}`,
        { method: "DELETE" }
      );

      let data = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }

      if (response.ok && data?.success !== false) {
        setModal(null);
        setNotice({
          type: "success",
          message: "Withdrawal request deleted successfully.",
        });
        await fetchWithdraws(false);
      } else {
        if (response.status === 409) await fetchWithdraws(false);
        setNotice({
          type: "error",
          message: getFriendlyError(
            response.status,
            "Unable to delete this withdrawal. Please try again."
          ),
        });
      }
    } catch {
      setNotice({
        type: "error",
        message: "Network error. Unable to delete the withdrawal.",
      });
    } finally {
      setProcessingId(null);
    }
  };

  const getCount = useCallback(
    (status) => withdraws.filter((w) => w.status === status).length,
    [withdraws]
  );

  const pendingAmount = useMemo(
    () =>
      withdraws
        .filter((w) => w.status === "pending")
        .reduce((sum, w) => sum + (Number(w.withdraw_amount) || 0), 0),
    [withdraws]
  );

  const filtered = useMemo(() => {
    const q = debouncedQuery.trim().toLowerCase();
    return withdraws.filter((withdraw) => {
      if (withdraw.status !== filter) return false;
      if (!q) return true;
      return (
        String(withdraw.profile_name || "").toLowerCase().includes(q) ||
        String(withdraw.profile_id || "").toLowerCase().includes(q) ||
        String(withdraw.user_email || "").toLowerCase().includes(q) ||
        String(withdraw.withdraw_id || "").toLowerCase().includes(q)
      );
    });
  }, [withdraws, filter, debouncedQuery]);

  useEffect(() => {
    setPage(1);
  }, [filter, debouncedQuery]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedWithdraws = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, safePage]);

  return (
    <div className="page ca-withdraw-page">
      {notice && (
        <div
          className={`ca-toast ${
            notice.type === "error" ? "ca-toast--error" : "ca-toast--success"
          }`}
          role="status"
        >
          {notice.message}
        </div>
      )}

      <div className="page-header">
        <div>
          <h2 className="page-title">Withdrawal Desk</h2>
          <p className="page-subtitle">
            Verify bank details and process player withdrawal payouts safely.
          </p>
        </div>

        <button
          type="button"
          className="btn-refresh"
          onClick={() => fetchWithdraws()}
          disabled={loading || processingId !== null || !isOnline}
        >
          <IconRefresh size={15} />
          <span>{loading ? "Loading..." : "Refresh"}</span>
        </button>
      </div>

      <div className="stat-grid">
        <CardStat
          label="Total Withdrawals"
          value={withdraws.length}
          subtitle="All payout requests"
          accent="crimson"
          icon={IconWithdraw}
        />
        <CardStat
          label="Pending Payouts"
          value={getCount("pending")}
          subtitle={`${formatINR(pendingAmount)} queued`}
          accent="amber"
          icon={IconWithdraw}
        />
        <CardStat
          label="Approved"
          value={getCount("approved")}
          subtitle="Completed payouts"
          accent="green"
          icon={IconWithdraw}
        />
        <CardStat
          label="Rejected"
          value={getCount("rejected")}
          subtitle="Declined payouts"
          accent="crimson"
          icon={IconWithdraw}
        />
      </div>

      <div className="ca-toolbar">
        <div className="ca-tabs" role="tablist" aria-label="Withdrawal status">
          {["pending", "approved", "rejected"].map((status) => (
            <button
              key={status}
              type="button"
              role="tab"
              aria-selected={filter === status}
              className={`ca-tab ${filter === status ? "active" : ""}`}
              onClick={() => setFilter(status)}
            >
              <span style={{ textTransform: "capitalize" }}>{status}</span>
              <span className="ca-tab-count">{getCount(status)}</span>
            </button>
          ))}
        </div>

        <div className="ca-search-box">
          <span className="ca-search-icon">
            <IconSearch size={16} />
          </span>
          <input
            type="text"
            className="ca-search-input"
            placeholder="Search player, profile ID, email, or withdraw ID..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="Search withdrawals"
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
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          <IconAlert size={16} />
          <div style={{ flex: 1 }}>{error}</div>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => fetchWithdraws()}
            disabled={!isOnline}
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="ca-panel">
          <div className="ca-skeleton ca-skeleton-row" />
          <div className="ca-skeleton ca-skeleton-row" />
          <div className="ca-skeleton ca-skeleton-row" />
        </div>
      ) : (
        <div className="table-container">
          <table className="data-table">
            <thead>
              <tr>
                <th>Player</th>
                <th>Profile ID</th>
                <th>Email</th>
                <th>Withdraw ID</th>
                <th>Amount</th>
                <th>Date / Time (IST)</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {paginatedWithdraws.length === 0 ? (
                <tr>
                  <td colSpan="8">
                    <div className="ca-empty-state">
                      <h4>No {filter} withdrawal requests</h4>
                      <p>
                        {searchQuery
                          ? "Try clearing your search filter."
                          : "Matching withdrawal requests will appear here."}
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedWithdraws.map((withdraw) => {
                  const statusTone =
                    withdraw.status === "approved"
                      ? "ca-badge--success"
                      : withdraw.status === "rejected"
                      ? "ca-badge--danger"
                      : "ca-badge--warning";

                  return (
                    <tr key={withdraw.withdraw_id}>
                      <td>
                        <strong>{withdraw.profile_name || "Unknown"}</strong>
                      </td>
                      <td>
                        <span className="mono ca-profile-chip">
                          {withdraw.profile_id || "—"}
                        </span>
                      </td>
                      <td className="ca-email-cell">
                        {withdraw.user_email || "—"}
                      </td>
                      <td>
                        <span className="mono">{withdraw.withdraw_id || "—"}</span>
                      </td>
                      <td>
                        <strong className="tabular-nums ca-withdraw-amt">
                          {formatINR(withdraw.withdraw_amount)}
                        </strong>
                      </td>
                      <td className="ca-date-cell">
                        {formatIndianDate(withdraw.created_at)}
                      </td>
                      <td>
                        <span className={`ca-badge ${statusTone}`}>
                          {withdraw.status || "unknown"}
                        </span>
                      </td>
                      <td>
                        <div className="ca-row-actions">
                          {withdraw.profile_id && (
                            <Link
                              to={`/user-bank-details/${encodeURIComponent(
                                withdraw.profile_id
                              )}`}
                              className="btn-secondary ca-btn-sm"
                              title="Inspect player bank account"
                            >
                              <IconBank size={13} />
                              <span>Bank</span>
                            </Link>
                          )}

                          {withdraw.status === "pending" ? (
                            <>
                              <button
                                type="button"
                                className="btn-success ca-btn-sm"
                                disabled={processingId !== null || !isOnline}
                                onClick={() =>
                                  openStatusModal(withdraw, "approved")
                                }
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                className="btn-danger ca-btn-sm"
                                disabled={processingId !== null || !isOnline}
                                onClick={() =>
                                  openStatusModal(withdraw, "rejected")
                                }
                              >
                                Reject
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="btn-danger ca-btn-sm"
                              disabled={processingId !== null || !isOnline}
                              onClick={() => openDeleteModal(withdraw)}
                            >
                              Delete
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {filtered.length > PAGE_SIZE && (
        <div className="ca-pagination">
          <span className="tabular-nums">
            Page {safePage} of {totalPages} ({filtered.length} records)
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

      {modal && (
        <div
          className="ca-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="withdraw-modal-title"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeModal();
          }}
        >
          <div className="ca-modal-card">
            <div className="ca-modal-header">
              <h3 id="withdraw-modal-title">
                {modal.type === "delete"
                  ? "Delete Withdrawal Record?"
                  : modal.status === "approved"
                  ? "Approve Withdrawal?"
                  : "Reject Withdrawal?"}
              </h3>
              <button
                type="button"
                className="ca-icon-btn"
                onClick={closeModal}
                disabled={processingId !== null}
                aria-label="Close modal"
              >
                <IconClose size={16} />
              </button>
            </div>

            <p className="ca-modal-body">
              {modal.type === "delete"
                ? "This withdrawal record will be permanently deleted."
                : modal.status === "approved"
                ? "Confirm that you have verified the player's bank details and payout amount before approving."
                : "Confirm rejection of this withdrawal request."}
            </p>

            <div className="ca-modal-kv ca-modal-kv--two">
              <div>
                <span>Player</span>
                <strong>{modal.withdraw.profile_name || "Unknown"}</strong>
              </div>
              <div>
                <span>Profile ID</span>
                <strong className="mono">{modal.withdraw.profile_id || "—"}</strong>
              </div>
              <div>
                <span>Withdraw ID</span>
                <strong className="mono">{modal.withdraw.withdraw_id || "—"}</strong>
              </div>
              <div>
                <span>Amount</span>
                <strong className="tabular-nums">
                  {formatINR(modal.withdraw.withdraw_amount)}
                </strong>
              </div>
            </div>

            <div className="ca-modal-actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={closeModal}
                disabled={processingId !== null}
              >
                Cancel
              </button>
              <button
                type="button"
                className={
                  modal.type === "delete" || modal.status === "rejected"
                    ? "btn-danger"
                    : "btn-primary"
                }
                onClick={modal.type === "delete" ? deleteWithdraw : updateStatus}
                disabled={processingId !== null || !isOnline}
              >
                {processingId !== null
                  ? "Processing..."
                  : modal.type === "delete"
                  ? "Delete Withdrawal"
                  : modal.status === "approved"
                  ? "Confirm Approval"
                  : "Confirm Rejection"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default WithdrawRequests;
