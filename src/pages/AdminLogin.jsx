import { useState } from "react";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import arenaBackdrop from "../assets/images/crimson_arena_backdrop_1796547654790.jpg";
import { getAdminAuthApiBase } from "../utils/auth";
import { useOnlineStatus } from "../utils/pwa";
import {
  IconAlert,
  IconEye,
  IconEyeOff,
  IconShield,
  IconWifiOff,
} from "../components/Icons";
import "./AdminLogin.css";

const API_URL = getAdminAuthApiBase();

const AdminLogin = () => {
  const [adminId, setAdminId] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const isOnline = useOnlineStatus();

  const navigate = useNavigate();

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (loading) return;

    if (!isOnline) {
      setError("You are currently offline. Connect to the internet to sign in.");
      return;
    }

    setError("");

    if (!adminId.trim() || !password) {
      setError("Please enter your Admin ID and password.");
      return;
    }

    setLoading(true);

    try {
      const res = await axios.post(
        `${API_URL}/admin/login`,
        {
          id: adminId.trim(),
          password: password,
        },
        {
          headers: {
            "Content-Type": "application/json",
          },
          timeout: 45000,
        }
      );

      if (res.data?.success && res.data?.token) {
        const token = res.data.token;

        localStorage.setItem("adminToken", token);
        localStorage.setItem("bgmi_admin_logged_in", "true");

        const verify = await axios.get(`${API_URL}/admin/verify`, {
          headers: {
            Authorization: `Bearer ${token}`,
          },
          timeout: 30000,
        });

        if (verify.data?.success) {
          navigate("/", { replace: true });
          return;
        }

        setError("Token verification failed. Please login again.");
        localStorage.removeItem("adminToken");
        localStorage.removeItem("bgmi_admin_logged_in");
      } else {
        setError(res.data?.message || "Invalid admin credentials.");
      }
    } catch (err) {
      const serverMessage = err.response?.data?.message;
      let fallbackMessage = "Admin login failed. Please check your credentials.";

      if (err.code === "ECONNABORTED") {
        fallbackMessage =
          "Auth server took too long to wake up. Please wait a few seconds and try again.";
      } else if (!err.response) {
        fallbackMessage =
          "Cannot reach the admin auth server. Check your connection or backend CORS origin settings.";
      }

      setError(serverMessage || fallbackMessage);

      localStorage.removeItem("adminToken");
      localStorage.removeItem("bgmi_admin_logged_in");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="ca-login-page">
      <div className="ca-login-layout">
        <section className="ca-login-hero" aria-hidden="true">
          <img
            src={arenaBackdrop}
            alt=""
            className="ca-login-hero-img"
          />
          <div className="ca-login-hero-overlay" />
          <div className="ca-login-hero-content">
            <div className="ca-login-hero-brand">
              <img
                src="/pwa-192x192.png"
                alt="Crimson Arena logo"
                className="ca-login-hero-logo"
              />
              <div>
                <span className="ca-login-hero-kicker">COMMAND CENTER</span>
                <h2>CRIMSON ARENA</h2>
              </div>
            </div>

            <div className="ca-login-hero-copy">
              <h1>Esports Operations &amp; Financial Control</h1>
              <p>
                Manage live tournaments, verify deposits and payouts, enforce
                anti-cheat device bans, and resolve player support tickets from
                one unified console.
              </p>
            </div>
          </div>
        </section>

        <section className="ca-login-panel">
          <div className="ca-login-card">
            <div className="ca-login-mobile-brand">
              <img src="/pwa-192x192.png" alt="Crimson Arena emblem" />
              <span>CRIMSON ARENA</span>
            </div>

            <div className="ca-login-heading">
              <span className="ca-badge ca-badge--danger">
                <IconShield size={13} />
                <span>Authorized Access</span>
              </span>
              <h1>Admin Sign In</h1>
              <p>Authenticate with your verified administrator credentials.</p>
            </div>

            {!isOnline && (
              <div className="alert alert-warning" role="alert">
                <IconWifiOff size={16} />
                <span>Offline detected. Network access is required to verify admin credentials.</span>
              </div>
            )}

            {error && (
              <div className="alert alert-error" role="alert">
                <IconAlert size={16} />
                <span>{error}</span>
              </div>
            )}

            <form className="ca-login-form" onSubmit={handleSubmit}>
              <div className="ca-field">
                <label htmlFor="adminId">Admin ID</label>
                <input
                  id="adminId"
                  className="ca-input"
                  type="text"
                  placeholder="Enter admin identifier"
                  value={adminId}
                  onChange={(e) => {
                    setAdminId(e.target.value);
                    setError("");
                  }}
                  autoComplete="username"
                  required
                  disabled={loading}
                />
              </div>

              <div className="ca-field">
                <label htmlFor="adminPassword">Password</label>
                <div className="ca-password-field">
                  <input
                    id="adminPassword"
                    className="ca-input"
                    type={showPassword ? "text" : "password"}
                    placeholder="Enter password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setError("");
                    }}
                    autoComplete="current-password"
                    required
                    disabled={loading}
                  />
                  <button
                    type="button"
                    className="ca-password-eye"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    disabled={loading}
                  >
                    {showPassword ? <IconEyeOff size={17} /> : <IconEye size={17} />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                className="btn-primary ca-login-submit"
                disabled={loading || !isOnline}
              >
                {loading ? "Verifying Credentials..." : "Enter Control Room"}
              </button>
            </form>

            <div className="ca-login-footer">
              <IconShield size={14} />
              <span>Protected session with server-side JWT verification</span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};

export default AdminLogin;
