import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { logoutAdmin } from "../utils/auth";
import { useOnlineStatus } from "../utils/pwa";
import PWAInstallButton from "./PWAInstallButton";
import {
  IconClock,
  IconLogout,
  IconMenu,
  IconWifi,
  IconWifiOff,
} from "./Icons";
import "./Topbar.css";

const ROUTE_META = [
  { match: /^\/$/, title: "Command Overview", subtitle: "Live Esports Operations" },
  { match: /^\/register-users/, title: "Player Directory", subtitle: "Registered Accounts & Wallets" },
  { match: /^\/security-management/, title: "Security & Bans", subtitle: "Device Fingerprint & Account Controls" },
  { match: /^\/admin-sessions/, title: "Admin Sessions", subtitle: "Active Console Logins & Revocation" },
  { match: /^\/tournament-management/, title: "Tournament Management", subtitle: "Create, Schedule & Control Matches" },
  { match: /^\/tournament-results/, title: "Results & Payouts", subtitle: "Kill Points & Winner Distribution" },
  { match: /^\/tournament\//, title: "Tournament Detail", subtitle: "Approvals, Room & Settlement" },
  { match: /^\/support/, title: "Live Support", subtitle: "Player Ticket Desk" },
  { match: /^\/rooms/, title: "Room Management", subtitle: "Room ID, Password & Broadcast" },
  { match: /^\/tdm-joins/, title: "Match Joins", subtitle: "Squad & Solo Entry Management" },
  { match: /^\/deposit-users/, title: "Deposit Verification", subtitle: "UTR & Wallet Credit Approvals" },
  { match: /^\/withdraw-requests/, title: "Withdrawal Desk", subtitle: "Payout Verification & Transfers" },
  { match: /^\/user-bank-details/, title: "Bank Verification", subtitle: "Player Payout Accounts" },
  { match: /^\/settings/, title: "Settings & Rules", subtitle: "Admin Profile, Rules & App Controls" },
];

const getIndianDateTime = () => {
  return new Date().toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
};

const Topbar = ({ onMenuToggle }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const isOnline = useOnlineStatus();
  const [currentTime, setCurrentTime] = useState(getIndianDateTime());

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(getIndianDateTime());
    }, 1000);

    return () => clearInterval(timer);
  }, []);

  const currentMeta =
    ROUTE_META.find((item) => item.match.test(location.pathname)) || {
      title: "Crimson Arena Admin",
      subtitle: "Esports Control Panel",
    };

  const handleLogout = () => {
    logoutAdmin(navigate);
  };

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          type="button"
          className="topbar-menu-btn"
          onClick={onMenuToggle}
          aria-label="Open navigation menu"
        >
          <IconMenu size={20} />
        </button>

        <div className="topbar-heading-content">
          <h1 className="topbar-title">{currentMeta.title}</h1>
          <p className="topbar-subtitle">{currentMeta.subtitle}</p>
        </div>
      </div>

      <div className="topbar-right">
        <div
          className={`topbar-conn-pill ${
            isOnline ? "topbar-conn-pill--online" : "topbar-conn-pill--offline"
          }`}
          title={isOnline ? "Network Connected" : "Offline — Write Actions Disabled"}
        >
          {isOnline ? <IconWifi size={14} /> : <IconWifiOff size={14} />}
          <span>{isOnline ? "Online" : "Offline"}</span>
        </div>

        <div className="topbar-clock" title="Indian Standard Time (IST)">
          <span className="topbar-clock-icon">
            <IconClock size={15} />
          </span>
          <div className="topbar-clock-content">
            <span className="topbar-time tabular-nums">{currentTime}</span>
            <span className="topbar-timezone">IST</span>
          </div>
        </div>

        <PWAInstallButton compact />

        <button
          type="button"
          className="logout-btn"
          onClick={handleLogout}
          aria-label="Logout from admin panel"
        >
          <IconLogout size={15} />
          <span className="logout-label">Logout</span>
        </button>
      </div>
    </header>
  );
};

export default Topbar;
