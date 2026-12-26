import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import CardStat from "../components/CardStat";
import {
  IconDownload,
  IconLogout,
  IconRefresh,
  IconSessions,
  IconSettings,
  IconShield,
  IconTrophy,
  IconWifi,
  IconWifiOff,
} from "../components/Icons";
import { clearAdminSession, isAdminLoggedIn, logoutAdmin } from "../utils/auth";
import { useOnlineStatus, usePWAInstall } from "../utils/pwa";
import { isSupabaseConfigured } from "../utils/supabaseClient";
import "./Settings.css";

const PREFS_KEY = "ca_admin_preferences";

const DEFAULT_PREFS = {
  refreshIntervalSec: 30,
  compactTables: false,
  confirmPayouts: true,
};

const loadPreferences = () => {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw);
    return {
      refreshIntervalSec: Number(parsed?.refreshIntervalSec) || 30,
      compactTables: Boolean(parsed?.compactTables),
      confirmPayouts: parsed?.confirmPayouts !== false,
    };
  } catch {
    return DEFAULT_PREFS;
  }
};

const Settings = () => {
  const navigate = useNavigate();
  const isOnline = useOnlineStatus();
  const { canInstall, isInstalled, isIOS, promptInstall } = usePWAInstall();

  const [prefs, setPrefs] = useState(loadPreferences);
  const [notice, setNotice] = useState("");
  const [clearingCache, setClearingCache] = useState(false);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const updatePref = (key, value) => {
    const next = { ...prefs, [key]: value };
    setPrefs(next);
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      setNotice("Console preferences saved locally.");
    } catch {
      setNotice("Unable to persist preferences in browser storage.");
    }
  };

  const resetPrefs = () => {
    setPrefs(DEFAULT_PREFS);
    try {
      localStorage.removeItem(PREFS_KEY);
      setNotice("Console preferences restored to defaults.");
    } catch {
      // ignore
    }
  };

  const handleInstall = async () => {
    const result = await promptInstall();
    if (result?.outcome === "accepted") {
      setNotice("Crimson Arena Admin installed as an app.");
    }
  };

  const purgeStaticCaches = async () => {
    setClearingCache(true);
    try {
      if ("serviceWorker" in navigator && navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({
          type: "CLEAR_ALL_CACHES",
        });
      }
      if ("caches" in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((key) => caches.delete(key)));
      }
      setNotice("Static asset caches cleared.");
    } catch {
      setNotice("Unable to clear caches.");
    } finally {
      setClearingCache(false);
    }
  };

  const sessionReady = isAdminLoggedIn();

  return (
    <div className="page ca-settings-page">
      {notice && (
        <div className="ca-toast ca-toast--success" role="status">
          {notice}
        </div>
      )}

      <div className="page-header">
        <div>
          <h2 className="page-title">Admin Console Settings &amp; Rules</h2>
          <p className="page-subtitle">
            Manage console preferences, PWA installation, cache state, and Crimson Arena tournament rules.
          </p>
        </div>

        <button
          type="button"
          className="btn-danger"
          onClick={() => logoutAdmin(navigate)}
        >
          <IconLogout size={15} />
          <span>Sign Out</span>
        </button>
      </div>

      <div className="stat-grid">
        <CardStat
          label="Connection"
          value={isOnline ? "Online" : "Offline"}
          subtitle="Network connectivity"
          accent={isOnline ? "green" : "crimson"}
          icon={isOnline ? IconWifi : IconWifiOff}
        />
        <CardStat
          label="Admin Session"
          value={sessionReady ? "Authenticated" : "Signed Out"}
          subtitle="Token stored in local browser session"
          accent={sessionReady ? "green" : "crimson"}
          icon={IconShield}
        />
        <CardStat
          label="PWA Mode"
          value={isInstalled ? "Installed" : canInstall ? "Ready" : "Browser"}
          subtitle={isIOS ? "Use Safari Share -> Add to Home Screen" : "App shell caching enabled"}
          accent="crimson"
          icon={IconDownload}
        />
        <CardStat
          label="Supabase Realtime"
          value={isSupabaseConfigured ? "Configured" : "Polling Mode"}
          subtitle={
            isSupabaseConfigured
              ? "Live event subscription active"
              : "Using visibility-aware REST polling"
          }
          accent={isSupabaseConfigured ? "green" : "amber"}
          icon={IconSettings}
        />
      </div>

      <div className="ca-settings-grid">
        <section className="ca-panel ca-settings-card">
          <h3>Console Preferences (Browser Local)</h3>
          <p className="page-subtitle">
            These display and refresh settings apply locally to this administrator browser.
          </p>

          <div className="ca-settings-rows">
            <div className="ca-settings-row">
              <div>
                <strong>Background Refresh Cadence</strong>
                <small>Interval used when dashboard tabs are visible</small>
              </div>
              <select
                className="ca-select ca-settings-select"
                value={prefs.refreshIntervalSec}
                onChange={(e) =>
                  updatePref("refreshIntervalSec", Number(e.target.value))
                }
                aria-label="Background refresh interval"
              >
                <option value={15}>Every 15s</option>
                <option value={30}>Every 30s</option>
                <option value={60}>Every 60s</option>
              </select>
            </div>

            <div className="ca-settings-row">
              <div>
                <strong>Double-Check Financial Confirmations</strong>
                <small>Require confirmation modals before deposits, payouts, and withdrawals</small>
              </div>
              <input
                type="checkbox"
                className="ca-settings-toggle"
                checked={prefs.confirmPayouts}
                onChange={(e) => updatePref("confirmPayouts", e.target.checked)}
                aria-label="Double-check financial confirmations"
              />
            </div>

            <div className="ca-settings-row">
              <div>
                <strong>Reset Browser Preferences</strong>
                <small>Restore default console configuration</small>
              </div>
              <button
                type="button"
                className="btn-secondary"
                onClick={resetPrefs}
              >
                Reset Defaults
              </button>
            </div>
          </div>
        </section>

        <section className="ca-panel ca-settings-card">
          <h3>App Shell, Cache &amp; Session Controls</h3>
          <p className="page-subtitle">
            Financial endpoints and admin tokens are never cached offline by the service worker.
          </p>

          <div className="ca-settings-actions-stack">
            {canInstall && (
              <button
                type="button"
                className="btn-primary"
                onClick={handleInstall}
              >
                <IconDownload size={15} />
                <span>Install Crimson Arena Admin App</span>
              </button>
            )}

            <button
              type="button"
              className="btn-secondary"
              onClick={purgeStaticCaches}
              disabled={clearingCache}
            >
              <IconRefresh size={15} />
              <span>
                {clearingCache ? "Clearing Caches..." : "Clear Static PWA Caches"}
              </span>
            </button>

            <Link to="/admin-sessions" className="btn-secondary">
              <IconSessions size={15} />
              <span>Manage Active Admin Sessions</span>
            </Link>

            <Link to="/security-management" className="btn-secondary">
              <IconShield size={15} />
              <span>Open Security &amp; Device Bans</span>
            </Link>

            <button
              type="button"
              className="btn-danger"
              onClick={() => {
                clearAdminSession();
                navigate("/admin-login", { replace: true });
              }}
            >
              <IconLogout size={15} />
              <span>Clear Session &amp; Lock Console</span>
            </button>
          </div>
        </section>
      </div>

      <section className="ca-panel">
        <div className="ca-panel-title">
          <span>Crimson Arena Operational Rules Reference</span>
          <IconTrophy size={17} />
        </div>

        <div className="ca-settings-rules-grid">
          <div className="ca-settings-rule">
            <h4>1. Deposit &amp; UTR Verification</h4>
            <p>
              Verify the player's UTR number and credited INR amount directly in your bank statement before clicking Approve. Rejected deposits require an optional clear reason for player support visibility.
            </p>
          </div>

          <div className="ca-settings-rule">
            <h4>2. Withdrawals &amp; Bank Accounts</h4>
            <p>
              Cross-check beneficiary holder name, IFSC, and UPI ID under Bank Accounts before marking any withdrawal as paid. Rejected withdrawals refund wallet balance server-side.
            </p>
          </div>

          <div className="ca-settings-rule">
            <h4>3. Match Results &amp; Settlement</h4>
            <p>
              Save player kill counts and ranks first, verify preview totals against the match prize pool, then publish/credit winnings once. Settled matches lock permanently against duplicate payouts.
            </p>
          </div>

          <div className="ca-settings-rule">
            <h4>4. Anti-Cheat &amp; Device Enforcement</h4>
            <p>
              Suspected emulators, modified clients, or repeat offenders can be suspended for 30 days or permanently banned at both the Profile ID and device Installation ID levels.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
};

export default Settings;
