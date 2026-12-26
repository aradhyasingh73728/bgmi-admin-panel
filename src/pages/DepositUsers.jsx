import { useCallback, useEffect, useMemo, useState } from "react";
import CardStat from "../components/CardStat";
import {
  IconAlert,
  IconClose,
  IconCopy,
  IconDeposit,
  IconRefresh,
  IconSearch,
} from "../components/Icons";
import { getAdminToken } from "../utils/auth";
import { useOnlineStatus } from "../utils/pwa";
import { formatINR, useDebounce } from "../utils/security";
import "./DepositUsers.css";

const API =
  window.location.hostname === "localhost" ||
  window.location.hostname === "127.0.0.1"
    ? "http://localhost:5002"
    : "https://deposit-and-join-tournament-server-5002.onrender.com";

const PAGE_SIZE = 20;

const getAdminHeaders = (withJson = false) => {
  const token = String(getAdminToken() || "").trim();
  if (!token) return null;

  const headers = {
    Authorization: `Bearer ${token}`,
  };
  if (withJson) headers["Content-Type"] = "application/json";
  return headers;
};

const getErrorMessage = (status, fallback) => {
  if (status === 401 || status === 403) {
    return "Your admin session has expired. Please log in again.";
  }
  if (status === 404) return "The requested deposit was not found.";
  if (status === 409) {
    return "This deposit has already been processed. The list has been refreshed.";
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

const DepositUsers = () => {
  const isOnline = useOnlineStatus();
  const [deposits, setDeposits] = useState([]);
  const [filter, setFilter] = useState("pending");
  const [searchQuery, setSearchQuery] = useState("");
  const debouncedQuery = useDebounce(searchQuery, 200);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(null);
  const [processingId, setProcessingId] = useState(null);
  const [modal, setModal] = useState(null);
  const [rejectReason, setRejectReason] = useState("");

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const fetchDeposits = useCallback(async (showLoader = true) => {
    if (navigator.onLine === false) {
      if (showLoader) setLoading(false);
      setError("Offline mode — reconnect to load deposit requests.");
      return;
    }

    try {
      if (showLoader) setLoading(true);
      setError("");

      const headers = getAdminHeaders();
      if (!headers) {
        setDeposits([]);
        setError("Admin token missing. Please log in again.");
        return;
      }

      const response = await fetch(`${API}/api/admin/deposits`, { headers });

      if (response.status === 401 || response.status === 403) {
        setDeposits([]);
        setError("Your admin session has expired. Please log in again.");
        return;
      }

      if (!response.ok) {
        throw new Error(
          getErrorMessage(response.status, "Unable to load deposits.")
        );
      }

      const data = await response.json();
      setDeposits(Array.isArray(data?.deposits) ? data.deposits : []);
    } catch (err) {
      setError(
        err.message && err.message !== "Failed to fetch"
          ? err.message
          : "Unable to connect to the server. Please check your connection."
      );
    } finally {
      if (showLoader) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchDeposits();
  }, [fetchDeposits]);

  const copyUtr = (utr) => {
    if (!utr) return;
    navigator.clipboard?.writeText(String(utr));
    setNotice({ type: "success", message: `Copied UTR: ${utr}` });
  };

  const openStatusModal = (deposit, status) => {
    if (!isOnline) {
      setNotice({
        type: "error",
        message: "Offline mode — connect to approve or reject deposits.",
      });
      return;
    }
    setRejectReason("");
    setModal({ type: "status", deposit, status });
  };

  const openDeleteModal = (deposit) => {
    if (!isOnline) {
      setNotice({
        type: "error",
        message: "Offline mode — connect to delete deposit records.",
      });
      return;
    }
    setModal({ type: "delete", deposit });
  };

  const closeModal = () => {
    if (processingId !== null) return;
    setModal(null);
    setRejectReason("");
  };

  const updateStatus = async () => {
    if (!modal || modal.type !== "status" || processingId !== null || !isOnline) {
      return;
    }

    const { deposit, status } = modal;
    const headers = getAdminHeaders(true);

    if (!headers) {
      setModal(null);
      setNotice({
        type: "error",
        message: "Admin token missing. Please log in again.",
      });
      return;
    }

    try {
      setProcessingId(deposit.id);
      setNotice(null);

      const response = await fetch(
        `${API}/api/admin/deposit-status/${deposit.id}`,
        {
          method: "PUT",
          headers,
          body: JSON.stringify({
            status,
            reason: status === "rejected" ? rejectReason.trim() : "",
          }),
        }
      );

      let data = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }

      if (response.ok && data?.success) {
        setModal(null);
        setRejectReason("");
        setNotice({
          type: "success",
          message:
            status === "approved"
              ? "Deposit approved and wallet credited successfully."
              : "Deposit rejected successfully.",
        });
        await fetchDeposits(false);
      } else {
        if (response.status === 409) await fetchDeposits(false);
        setNotice({
          type: "error",
          message: getErrorMessage(
            response.status,
            "Unable to update this deposit. Please try again."
          ),
        });
      }
    } catch {
      setNotice({
        type: "error",
        message: "Network error. Unable to update the deposit.",
      });
    } finally {
      setProcessingId(null);
    }
  };

  const deleteDeposit = async () => {
    if (!modal || modal.type !== "delete" || processingId !== null || !isOnline) {
      return;
    }

    const { deposit } = modal;
    const headers = getAdminHeaders();

    if (!headers) {
      setModal(null);
      setNotice({
        type: "error",
        message: "Admin token missing. Please log in again.",
      });
      return;
    }

    try {
      setProcessingId(deposit.id);
      setNotice(null);

      const response = await fetch(`${API}/api/admin/deposit/${deposit.id}`, {
        method: "DELETE",
        headers,
      });

      if (response.ok) {
        setModal(null);
        setNotice({ type: "success", message: "Deposit deleted successfully." });
        await fetchDeposits(false);
      } else {
        if (response.status === 409) await fetchDeposits(false);
        setNotice({
          type: "error",
          message: getErrorMessage(
            response.status,
            "Unable to delete this deposit. Please try again."
          ),
        });
      }
    } catch {
      setNotice({
        type: "error",
        message: "Network error. Unable to delete the deposit.",
      });
    } finally {
      setProcessingId(null);
    }
  };

  const getCount = useCallback(
    (status) => deposits.filter((d) => d.status === status).length,
    [deposits]
  );

  const pendingAmount = useMemo(
    () =>
      deposits
        .filter((d) => d.status === "pending")
        .reduce((sum, d) => sum + (Number(d.amount) || 0), 0),
    [deposits]
  );

  const filteredDeposits = useMemo(() => {
    const q = debouncedQuery.trim().toLowerCase();
    return deposits.filter((deposit) => {
      if (deposit.status !== filter) return false;
      if (!q) return true;
      return (
        String(deposit.name || "").toLowerCase().includes(q) ||
        String(deposit.profile_id || "").toLowerCase().includes(q) ||
        String(deposit.email || "").toLowerCase().includes(q) ||
        String(deposit.utr || "").toLowerCase().includes(q)
      );
    });
  }, [deposits, filter, debouncedQuery]);

  useEffect(() => {
    setPage(1);
  }, [filter, debouncedQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredDeposits.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedDeposits = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredDeposits.slice(start, start + PAGE_SIZE);
  }, [filteredDeposits, safePage]);

  return (
    <div className="page ca-deposit-page">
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
          <h2 className="page-title">Deposit Verification</h2>
          <p className="page-subtitle">
            Verify UTR references against bank statements before crediting player wallets.
          </p>
        </div>

        <button
          type="button"
          className="btn-refresh"
          onClick={() => fetchDeposits()}
          disabled={loading || processingId !== null || !isOnline}
        >
          <IconRefresh size={15} />
          <span>{loading ? "Loading..." : "Refresh"}</span>
        </button>
      </div>

      <div className="stat-grid">
        <CardStat
          label="Total Requests"
          value={deposits.length}
          subtitle="All deposit submissions"
          accent="crimson"
          icon={IconDeposit}
        />
        <CardStat
          label="Pending Review"
          value={getCount("pending")}
          subtitle={`${formatINR(pendingAmount)} awaiting check`}
          accent="amber"
          icon={IconDeposit}
        />
        <CardStat
          label="Approved"
          value={getCount("approved")}
          subtitle="Wallet credited"
          accent="green"
          icon={IconDeposit}
        />
        <CardStat
          label="Rejected"
          value={getCount("rejected")}
          subtitle="Declined submissions"
          accent="crimson"
          icon={IconDeposit}
        />
      </div>

      <div className="ca-toolbar">
        <div className="ca-tabs" role="tablist" aria-label="Deposit status">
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
            placeholder="Search user, profile ID, email, or UTR..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="Search deposits"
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
            onClick={() => fetchDeposits()}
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
                <th>Amount</th>
                <th>UTR</th>
                <th>Date / Time (IST)</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {paginatedDeposits.length === 0 ? (
                <tr>
                  <td colSpan="8">
                    <div className="ca-empty-state">
                      <h4>No {filter} deposit records</h4>
                      <p>
                        {searchQuery
                          ? "Try clearing your search filter."
                          : "Matching deposits will appear here."}
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedDeposits.map((deposit) => {
                  const statusTone =
                    deposit.status === "approved"
                      ? "ca-badge--success"
                      : deposit.status === "rejected"
                      ? "ca-badge--danger"
                      : "ca-badge--warning";

                  return (
                    <tr key={deposit.id}>
                      <td>
                        <strong>{deposit.name || "Unknown"}</strong>
                      </td>
                      <td>
                        <span className="mono ca-profile-chip">
                          {deposit.profile_id || "—"}
                        </span>
                      </td>
                      <td className="ca-email-cell">{deposit.email || "—"}</td>
                      <td>
                        <strong className="tabular-nums ca-deposit-amt">
                          {formatINR(deposit.amount)}
                        </strong>
                      </td>
                      <td>
                        <div className="ca-utr-cell">
                          <span className="mono">{deposit.utr || "—"}</span>
                          {deposit.utr && (
                            <button
                              type="button"
                              className="ca-icon-btn"
                              onClick={() => copyUtr(deposit.utr)}
                              aria-label="Copy UTR"
                            >
                              <IconCopy size={13} />
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="ca-date-cell">
                        {deposit.date_ist || formatIndianDate(deposit.date)}
                      </td>
                      <td>
                        <span className={`ca-badge ${statusTone}`}>
                          {deposit.status || "unknown"}
                        </span>
                      </td>
                      <td>
                        <div className="ca-row-actions">
                          {deposit.status === "pending" ? (
                            <>
                              <button
                                type="button"
                                className="btn-success ca-btn-sm"
                                disabled={processingId !== null || !isOnline}
                                onClick={() =>
                                  openStatusModal(deposit, "approved")
                                }
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                className="btn-danger ca-btn-sm"
                                disabled={processingId !== null || !isOnline}
                                onClick={() =>
                                  openStatusModal(deposit, "rejected")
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
                              onClick={() => openDeleteModal(deposit)}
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

      {filteredDeposits.length > PAGE_SIZE && (
        <div className="ca-pagination">
          <span className="tabular-nums">
            Page {safePage} of {totalPages} ({filteredDeposits.length} records)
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
          aria-labelledby="deposit-modal-title"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeModal();
          }}
        >
          <div className="ca-modal-card">
            <div className="ca-modal-header">
              <h3 id="deposit-modal-title">
                {modal.type === "delete"
                  ? "Delete Deposit Record?"
                  : modal.status === "approved"
                  ? "Approve Deposit & Credit Wallet?"
                  : "Reject Deposit Request?"}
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
                ? "This deposit record will be permanently removed."
                : modal.status === "approved"
                ? "Confirm that you have verified this UTR payment in your bank statement before crediting the player's wallet."
                : "Provide an optional rejection note for this deposit submission."}
            </p>

            <div className="ca-modal-kv">
              <div>
                <span>Profile ID</span>
                <strong className="mono">{modal.deposit.profile_id || "—"}</strong>
              </div>
              <div>
                <span>Amount</span>
                <strong className="tabular-nums">
                  {formatINR(modal.deposit.amount)}
                </strong>
              </div>
              <div>
                <span>UTR Reference</span>
                <strong className="mono">{modal.deposit.utr || "—"}</strong>
              </div>
            </div>

            {modal.type === "status" && modal.status === "rejected" && (
              <div className="ca-field" style={{ marginTop: 14 }}>
                <label htmlFor="deposit-reject-reason">
                  Rejection Reason (Optional)
                </label>
                <textarea
                  id="deposit-reject-reason"
                  className="ca-textarea"
                  value={rejectReason}
                  onChange={(event) => setRejectReason(event.target.value)}
                  placeholder="Example: Invalid UTR or duplicate reference..."
                  maxLength={500}
                />
              </div>
            )}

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
                onClick={modal.type === "delete" ? deleteDeposit : updateStatus}
                disabled={processingId !== null || !isOnline}
              >
                {processingId !== null
                  ? "Processing..."
                  : modal.type === "delete"
                  ? "Delete Deposit"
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

export default DepositUsers;
