import React from "react";
import { NavLink } from "react-router-dom";
import {
  IconBank,
  IconChat,
  IconClose,
  IconDashboard,
  IconDeposit,
  IconKey,
  IconMedal,
  IconSessions,
  IconSettings,
  IconShield,
  IconSwords,
  IconTrophy,
  IconUsers,
  IconWithdraw,
} from "./Icons";
import "./Sidebar.css";

const NAV_SECTIONS = [
  {
    label: "Command",
    items: [
      { to: "/", label: "Dashboard", icon: IconDashboard, end: true },
      { to: "/tournament-management", label: "Tournaments", icon: IconTrophy },
      { to: "/rooms", label: "Room ID & Password", icon: IconKey },
      { to: "/tdm-joins", label: "TDM & Classic Joins", icon: IconSwords },
      { to: "/tournament-results", label: "Results & Payouts", icon: IconMedal },
    ],
  },
  {
    label: "Players & Finance",
    items: [
      { to: "/register-users", label: "Registered Users", icon: IconUsers },
      { to: "/deposit-users", label: "Deposit Requests", icon: IconDeposit },
      { to: "/withdraw-requests", label: "Withdraw Requests", icon: IconWithdraw },
      { to: "/user-bank-details", label: "Bank Details", icon: IconBank },
      { to: "/support", label: "Live Support", icon: IconChat },
    ],
  },
  {
    label: "Security & System",
    items: [
      { to: "/security-management", label: "Security & Bans", icon: IconShield },
      { to: "/admin-sessions", label: "Admin Sessions", icon: IconSessions },
      { to: "/settings", label: "Settings & Rules", icon: IconSettings },
    ],
  },
];

const Sidebar = ({ isOpen = false, onClose }) => {
  return (
    <aside
      className={`sidebar ${isOpen ? "sidebar--open" : ""}`}
      aria-label="Admin navigation"
    >
      <div className="sidebar-logo">
        <div className="sidebar-brand">
          <img
            src="/pwa-192x192.png"
            alt="Crimson Arena emblem"
            className="sidebar-brand-icon"
          />
          <div className="sidebar-brand-text">
            <span className="logo-main">CRIMSON ARENA</span>
            <span className="logo-sub">ESPORTS COMMAND</span>
          </div>
        </div>

        {onClose && (
          <button
            type="button"
            className="sidebar-close-btn"
            onClick={onClose}
            aria-label="Close navigation menu"
          >
            <IconClose size={18} />
          </button>
        )}
      </div>

      <nav className="sidebar-nav">
        {NAV_SECTIONS.map((section) => (
          <div key={section.label} className="sidebar-group">
            <div className="sidebar-group-label">{section.label}</div>
            {section.items.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={() => onClose?.()}
                  className={({ isActive }) =>
                    `nav-item ${isActive ? "active" : ""}`
                  }
                >
                  <span className="nav-item-icon">
                    <Icon size={17} />
                  </span>
                  <span className="nav-item-label">{item.label}</span>
                </NavLink>
              );
            })}
          </div>
        ))}
      </nav>
    </aside>
  );
};

export default Sidebar;
