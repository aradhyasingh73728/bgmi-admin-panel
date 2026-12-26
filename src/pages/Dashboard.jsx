import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link } from "react-router-dom";
import CardStat from "../components/CardStat";
import {
  IconAlert,
  IconBank,
  IconDeposit,
  IconRefresh,
  IconShield,
  IconTrophy,
  IconUsers,
  IconWithdraw,
} from "../components/Icons";
import { getAdminToken } from "../utils/auth";
import { useOnlineStatus } from "../utils/pwa";
import { formatINR, useVisibilityPolling } from "../utils/security";
import {
  isSupabaseConfigured,
  subscribeTableChanges,
} from "../utils/supabaseClient";
import "./Dashboard.css";

const API_BASE =
  window.location.hostname === "localhost"
    ? "http://localhost:5004"
    : "https://bgmi-admin-dashboard-server-5004.onrender.com";

const timeAgo = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";

  const diff = Math.max(0, Date.now() - date.getTime());
  const seconds = Math.floor(diff / 1000);
  if (seconds < 60) return `${seconds}s ago`;

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;

  return `${Math.floor(hours / 24)}d ago`;
};

const Dashboard = () => {
  const isOnline = useOnlineStatus();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [lastUpdated, setLastUpdated] = useState(null);
  const [toast, setToast] = useState(null);
  const abortRef = useRef(null);

  const showToast = useCallback((message, type = "success") => {
    setToast({ id: Date.now(), message, type });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(timer);
  }, [toast]);

  const loadDashboard = useCallback(
    async (silent = false, notify = false) => {
      if (navigator.onLine === false) {
        if (!silent) {
          setLoading(false);
          setError("Offline mode — reconnect to load live dashboard metrics.");
        }
        return;
      }

      if (abortRef.current) {
        abortRef.current.abort();
      }
      const controller = new AbortController();
      abortRef.current = controller;

      try {
        if (silent) setRefreshing(true);
        else setLoading(true);
        setError("");

        const token = getAdminToken();
        if (!token) {
          throw new Error("Admin session missing. Please login again.");
        }

        const res = await fetch(`${API_BASE}/api/admin/dashboard-overview`, {
          method: "GET",
          cache: "no-store",
          signal: controller.signal,
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });

        const result = await res.json();
        if (!res.ok || !result.success) {
          throw new Error(result.error || `HTTP ${res.status}`);
        }

        setData(result);
        setLastUpdated(new Date(result.generatedAt || Date.now()));
        if (notify) showToast("Dashboard updated successfully.", "success");
      } catch (err) {
        if (err.name === "AbortError") return;
        const message = err.message || "Dashboard data load failed.";
        setError(message);
        if (notify) showToast(message, "error");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    loadDashboard(false);
    return () => {
      abortRef.current?.abort();
    };
  }, [loadDashboard]);

  // Visibility-aware & online-aware 15s polling fallback
  useVisibilityPolling(() => loadDashboard(true), 15000, isOnline);

  // Optional Supabase Realtime triggers if client keys exist
  useEffect(() => {
    if (!isSupabaseConfigured) return undefined;
    const unsubDeposits = subscribeTableChanges("deposits", () =>
      loadDashboard(true)
    );
    const unsubWithdraws = subscribeTableChanges("withdrawals", () =>
      loadDashboard(true)
    );
    return () => {
      unsubDeposits();
      unsubWithdraws();
    };
  }, [loadDashboard]);

  const stats = useMemo(() => data?.stats || {}, [data]);

  const financialChartRows = useMemo(() => {
    const approvedDep = Number(stats.deposits?.approvedAmount || 0);
    const approvedWd = Number(stats.withdrawals?.approvedAmount || 0);
    const pendingDep = Number(stats.deposits?.pendingAmount || 0);
    const pendingWd = Number(stats.withdrawals?.pendingAmount || 0);
    const walletTotal = Number(stats.users?.walletBalance || 0);

    const maxVal = Math.max(
      approvedDep,
      approvedWd,
      pendingDep,
      pendingWd,
      walletTotal,
      1
    );

    return [
      {
        label: "User Wallet Pool",
        value: walletTotal,
        pct: Math.round((walletTotal / maxVal) * 100),
        color: "#F32636",
      },
      {
        label: "Approved Deposits",
        value: approvedDep,
        pct: Math.round((approvedDep / maxVal) * 100),
        color: "#22C55E",
      },
      {
        label: "Approved Withdrawals",
        value: approvedWd,
        pct: Math.round((approvedWd / maxVal) * 100),
        color: "#38BDF8",
      },
      {
        label: "Pending Deposits",
        value: pendingDep,
        pct: Math.round((pendingDep / maxVal) * 100),
        color: "#F59E0B",
      },
      {
        label: "Pending Withdrawals",
        value: pendingWd,
        pct: Math.round((pendingWd / maxVal) * 100),
        color: "#FB7185",
      },
    ];
  }, [stats]);

  const recentActivity = useMemo(() => {
    return (data?.recentActivity || []).filter((item) =>
      ["deposit", "withdraw"].includes(String(item.type).toLowerCase())
    );
  }, [data]);

  if (loading && !data) {
    return (
      <div className="page ca-dashboard">
        <div className="stat-grid">
          <div className="ca-skeleton ca-skeleton-card" />
          <div className="ca-skeleton ca-skeleton-card" />
          <div className="ca-skeleton ca-skeleton-card" />
          <div className="ca-skeleton ca-skeleton-card" />
        </div>
        <div className="ca-dashboard-grid">
          <div className="ca-skeleton" style={{ height: 280 }} />
          <div className="ca-skeleton" style={{ height: 280 }} />
        </div>
      </div>
    );
  }

  return (
    <div className="page ca-dashboard">
      {toast && (
        <div
          key={toast.id}
          className={`ca-toast ca-toast--${toast.type}`}
          role="status"
        >
          {toast.message}
        </div>
      )}

      <div className="page-header">
        <div>
          <h2 className="page-title">Operations Overview</h2>
          <p className="page-subtitle">
            Real-time metrics across users, wallets, deposits, withdrawals, and server modules.
          </p>
        </div>

        <div className="page-header-actions">
          <span className="ca-sync-meta tabular-nums">
            Last sync:{" "}
            <strong>
              {lastUpdated
                ? lastUpdated.toLocaleTimeString("en-IN")
                : "Updating"}
            </strong>
          </span>

          <button
            type="button"
            className="btn-refresh"
            onClick={() => loadDashboard(true, true)}
            disabled={refreshing || !isOnline}
          >
            <IconRefresh size={15} />
            <span>{refreshing ? "Syncing..." : "Refresh"}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          <IconAlert size={16} />
          <div style={{ flex: 1 }}>
            <strong>Unable to reach dashboard service:</strong> {error}
          </div>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => loadDashboard(true, true)}
            disabled={refreshing || !isOnline}
          >
            Retry
          </button>
        </div>
      )}

      <div className="stat-grid">
        <CardStat
          label="Registered Users"
          value={(stats.users?.total || 0).toLocaleString("en-IN")}
          subtitle={`${stats.users?.verified || 0} verified accounts`}
          accent="crimson"
          icon={IconUsers}
        />
        <CardStat
          label="Wallet Pool"
          value={formatINR(stats.users?.walletBalance)}
          subtitle="Active combined user balances"
          accent="green"
          icon={IconBank}
        />
        <CardStat
          label="Pending Deposits"
          value={stats.deposits?.pending || 0}
          subtitle={formatINR(stats.deposits?.pendingAmount)}
          accent="amber"
          icon={IconDeposit}
        />
        <CardStat
          label="Pending Withdrawals"
          value={stats.withdrawals?.pending || 0}
          subtitle={formatINR(stats.withdrawals?.pendingAmount)}
          accent="crimson"
          icon={IconWithdraw}
        />
      </div>

      <div className="ca-quick-actions">
        <Link to="/tournament-management" className="ca-quick-link">
          <IconTrophy size={16} />
          <span>Manage Tournaments</span>
        </Link>
        <Link to="/deposit-users" className="ca-quick-link">
          <IconDeposit size={16} />
          <span>Verify Deposits ({stats.deposits?.pending || 0})</span>
        </Link>
        <Link to="/withdraw-requests" className="ca-quick-link">
          <IconWithdraw size={16} />
          <span>Process Payouts ({stats.withdrawals?.pending || 0})</span>
        </Link>
        <Link to="/security-management" className="ca-quick-link">
          <IconShield size={16} />
          <span>Security &amp; Bans</span>
        </Link>
      </div>

      <div className="ca-dashboard-grid">
        <section className="ca-panel">
          <div className="ca-panel-title">
            <span>Financial Flow Comparison</span>
            <span className="ca-badge ca-badge--neutral tabular-nums">
              {stats.banks?.verified || 0}/{stats.banks?.total || 0} Banks Verified
            </span>
          </div>

          <div className="ca-chart-bars">
            {financialChartRows.map((row) => (
              <div key={row.label} className="ca-chart-row">
                <div className="ca-chart-meta">
                  <span>{row.label}</span>
                  <strong className="tabular-nums">{formatINR(row.value)}</strong>
                </div>
                <div className="ca-chart-track">
                  <div
                    className="ca-chart-fill"
                    style={{
                      width: `${Math.max(row.pct, row.value > 0 ? 4 : 0)}%`,
                      backgroundColor: row.color,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="ca-panel">
          <div className="ca-panel-title">
            <span>System Module Connectivity</span>
            <span
              className={`ca-badge ${
                data?.modules?.database
                  ? "ca-badge--success"
                  : "ca-badge--danger"
              }`}
            >
              DB {data?.modules?.database ? "Connected" : "Issue"}
            </span>
          </div>

          <div className="ca-module-list">
            {Object.entries(data?.modules || {}).map(([name, ok]) => (
              <div className="ca-module-row" key={name}>
                <span className="ca-module-name">
                  {name.replace(/^./, (c) => c.toUpperCase())}
                </span>
                <span
                  className={`ca-badge ${
                    ok ? "ca-badge--success" : "ca-badge--danger"
                  }`}
                >
                  {ok ? "Online" : "Error"}
                </span>
              </div>
            ))}

            {Object.keys(data?.modules || {}).length === 0 && (
              <div className="ca-empty-state">
                <p>No module telemetry returned by overview endpoint.</p>
              </div>
            )}
          </div>
        </section>
      </div>

      <section className="ca-panel ca-activity-panel">
        <div className="ca-panel-title">
          <span>Recent Deposit &amp; Withdrawal Activity</span>
          <span className="ca-badge ca-badge--neutral tabular-nums">
            {recentActivity.length} Events
          </span>
        </div>

        {recentActivity.length === 0 ? (
          <div className="ca-empty-state">
            <h4>No recent financial events</h4>
            <p>Deposit and withdrawal events from your players will appear here.</p>
          </div>
        ) : (
          <div className="ca-activity-list">
            {recentActivity.map((item) => {
              const type = String(item.type).toLowerCase();
              const statusLower = String(item.status || "").toLowerCase();
              const badgeTone =
                statusLower === "approved"
                  ? "ca-badge--success"
                  : statusLower === "rejected"
                  ? "ca-badge--danger"
                  : "ca-badge--warning";

              return (
                <div className="ca-activity-row" key={item.id}>
                  <div className="ca-activity-left">
                    <span
                      className={`ca-activity-type ca-activity-type--${type}`}
                    >
                      {type === "deposit" ? (
                        <IconDeposit size={16} />
                      ) : (
                        <IconWithdraw size={16} />
                      )}
                    </span>
                    <div className="ca-activity-info">
                      <strong>
                        {item.title ||
                          (type === "deposit" ? "Deposit" : "Withdrawal")}
                      </strong>
                      <span>
                        {item.subtitle || "—"} · {timeAgo(item.timestamp)}
                      </span>
                    </div>
                  </div>

                  <div className="ca-activity-right">
                    {Number(item.amount || 0) > 0 && (
                      <strong className="tabular-nums">
                        {formatINR(item.amount)}
                      </strong>
                    )}
                    <span className={`ca-badge ${badgeTone}`}>
                      {item.status || "Pending"}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};

export default Dashboard;
