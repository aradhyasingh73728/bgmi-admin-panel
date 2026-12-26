import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import axios from "axios";
import CardStat from "../components/CardStat";
import {
  IconAlert,
  IconBank,
  IconClock,
  IconClose,
  IconCopy,
  IconRefresh,
  IconSearch,
  IconShield,
} from "../components/Icons";
import { useOnlineStatus } from "../utils/pwa";
import { useDebounce } from "../utils/security";
import "./UserBankDetails.css";

const ADMIN_API =
  window.location.hostname === "localhost" ||
  window.location.hostname === "127.0.0.1"
    ? "http://localhost:5003"
    : "https://withdraw-server-3.onrender.com";

const PAGE_SIZE = 20;

const getErrorMessage = (error) => {
  const status = error?.response?.status;
  if (status === 401 || status === 403) {
    return "You are not authorized to view bank details. Please check your admin session.";
  }
  if (status === 404) return "The bank details endpoint was not found.";
  if (status >= 500) {
    return "The server is temporarily unavailable. Please try again.";
  }
  if (!error?.response) {
    return "Unable to connect to the server. Please check your connection.";
  }
  return error?.response?.data?.message || "Unable to load bank details.";
};

const formatIndianDate = (dateValue) => {
  if (!dateValue) return "—";
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return String(dateValue);

  return date.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
};

const UserBankDetails = () => {
  const { userId } = useParams();
  const isOnline = useOnlineStatus();
  const [banks, setBanks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [lastUpdated, setLastUpdated] = useState("");
  const [searchQuery, setSearchQuery] = useState(() =>
    userId ? decodeURIComponent(userId) : ""
  );
  const debouncedQuery = useDebounce(searchQuery, 200);
  const [page, setPage] = useState(1);
  const [toast, setToast] = useState(null);

  useEffect(() => {
    if (userId) {
      setSearchQuery(decodeURIComponent(userId));
    }
  }, [userId]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(timer);
  }, [toast]);

  const fetchAllBanks = useCallback(async (showLoader = true) => {
    if (navigator.onLine === false) {
      if (showLoader) setLoading(false);
      setError("Offline mode — reconnect to load bank records.");
      return;
    }

    try {
      if (showLoader) setLoading(true);
      setError("");

      // Preserve CORS-safe simple GET without extra headers on server 5003
      const { data } = await axios.get(`${ADMIN_API}/api/admin/all-banks`, {
        timeout: 20000,
      });

      const bankList = Array.isArray(data?.banks) ? data.banks : [];
      const enhancedBanks = bankList.map((bank) => ({
        ...bank,
        displayUserId: bank.user_id || "N/A",
        displayName: bank.profile_name || bank.account_holder || "Unknown",
        displayTime: formatIndianDate(bank.created_at_ist || bank.created_at),
      }));

      setBanks(enhancedBanks);
      setLastUpdated(
        new Date().toLocaleTimeString("en-IN", {
          timeZone: "Asia/Kolkata",
          hour: "2-digit",
          minute: "2-digit",
          hour12: true,
        })
      );
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      if (showLoader) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAllBanks();
  }, [fetchAllBanks]);

  const copyValue = (label, value) => {
    if (!value) return;
    navigator.clipboard?.writeText(String(value));
    setToast(`${label} copied`);
  };

  const filteredBanks = useMemo(() => {
    const q = debouncedQuery.trim().toLowerCase();
    if (!q) return banks;
    return banks.filter(
      (b) =>
        String(b.displayUserId || "").toLowerCase().includes(q) ||
        String(b.displayName || "").toLowerCase().includes(q) ||
        String(b.account_holder || "").toLowerCase().includes(q) ||
        String(b.bank_name || "").toLowerCase().includes(q) ||
        String(b.account_number || "").toLowerCase().includes(q) ||
        String(b.ifsc_code || "").toLowerCase().includes(q)
    );
  }, [banks, debouncedQuery]);

  useEffect(() => {
    setPage(1);
  }, [debouncedQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredBanks.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedBanks = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredBanks.slice(start, start + PAGE_SIZE);
  }, [filteredBanks, safePage]);

  return (
    <div className="page ca-bank-page">
      {toast && (
        <div className="ca-toast ca-toast--success" role="status">
          {toast}
        </div>
      )}

      <div className="page-header">
        <div>
          <h2 className="page-title">User Bank Details</h2>
          <p className="page-subtitle">
            Verify submitted payout bank accounts, IFSC codes, and holder names.
          </p>
        </div>

        <div className="page-header-actions">
          {userId && (
            <Link to="/user-bank-details" className="btn-secondary">
              Show All Accounts
            </Link>
          )}
          <button
            type="button"
            className="btn-refresh"
            onClick={() => fetchAllBanks()}
            disabled={loading || !isOnline}
          >
            <IconRefresh size={15} />
            <span>{loading ? "Loading..." : "Refresh"}</span>
          </button>
        </div>
      </div>

      <div className="stat-grid">
        <CardStat
          label="Total Bank Records"
          value={banks.length}
          subtitle="Submitted player accounts"
          accent="crimson"
          icon={IconBank}
        />
        <CardStat
          label="Filtered Results"
          value={filteredBanks.length}
          subtitle={searchQuery ? `Matching "${searchQuery}"` : "All records shown"}
          accent="green"
          icon={IconSearch}
        />
        <CardStat
          label="Last Synced (IST)"
          value={lastUpdated || "--:--"}
          subtitle="Server 5003"
          accent="amber"
          icon={IconClock}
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
            placeholder="Search user ID, holder, bank, account number, or IFSC..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="Search bank details"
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
            onClick={() => fetchAllBanks()}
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
                <th>ID</th>
                <th>User ID</th>
                <th>Profile</th>
                <th>Account Holder</th>
                <th>Bank</th>
                <th>Account Number</th>
                <th>IFSC</th>
                <th>Time (IST)</th>
              </tr>
            </thead>
            <tbody>
              {paginatedBanks.length === 0 ? (
                <tr>
                  <td colSpan="8">
                    <div className="ca-empty-state">
                      <h4>No matching bank accounts</h4>
                      <p>
                        {searchQuery
                          ? "Try clearing your search filter."
                          : "Bank account records will appear when submitted by players."}
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedBanks.map((bank, index) => (
                  <tr key={bank.id || bank.user_id || index}>
                    <td className="tabular-nums ca-muted-cell">
                      {bank.id ?? "—"}
                    </td>
                    <td>
                      <span className="mono ca-profile-chip">
                        {bank.displayUserId}
                      </span>
                    </td>
                    <td>
                      <strong>{bank.displayName}</strong>
                    </td>
                    <td>{bank.account_holder || "—"}</td>
                    <td>{bank.bank_name || "—"}</td>
                    <td>
                      <div className="ca-copy-cell">
                        <span className="mono">
                          {bank.account_number || "—"}
                        </span>
                        {bank.account_number && (
                          <button
                            type="button"
                            className="ca-icon-btn"
                            onClick={() =>
                              copyValue("Account number", bank.account_number)
                            }
                            aria-label="Copy account number"
                          >
                            <IconCopy size={13} />
                          </button>
                        )}
                      </div>
                    </td>
                    <td>
                      <div className="ca-copy-cell">
                        <span className="mono">{bank.ifsc_code || "—"}</span>
                        {bank.ifsc_code && (
                          <button
                            type="button"
                            className="ca-icon-btn"
                            onClick={() => copyValue("IFSC", bank.ifsc_code)}
                            aria-label="Copy IFSC code"
                          >
                            <IconCopy size={13} />
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="ca-date-cell">{bank.displayTime}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {filteredBanks.length > PAGE_SIZE && (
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

      <div className="ca-bank-security-note">
        <IconShield size={15} />
        <span>
          Bank account numbers and IFSC records are sensitive financial data. Only authorized admins should access or share them.
        </span>
      </div>
    </div>
  );
};

export default UserBankDetails;
