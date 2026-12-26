import {
  BrowserRouter as Router,
  Routes,
  Route,
  Navigate,
  useNavigate,
  useLocation,
} from "react-router-dom";
import { useCallback, useEffect, useState } from "react";
import axios from "axios";

import Sidebar from "./components/Sidebar";
import Topbar from "./components/Topbar";
import {
  OnlineStatusBanner,
  ServiceWorkerUpdateBanner,
} from "./components/OnlineStatusBanner";

import Dashboard from "./pages/Dashboard";
import RegisterUsers from "./pages/RegisterUsers";
import RoomManagement from "./pages/RoomManagement";
import TdmJoins from "./pages/TdmJoins";
import Settings from "./pages/Settings";
import AdminLogin from "./pages/AdminLogin";
import DepositUsers from "./pages/DepositUsers";
import WithdrawRequests from "./pages/WithdrawRequests";
import UserBankDetails from "./pages/UserBankDetails";
import AdminTournamentDetail from "./pages/AdminTournamentDetail";
import TournamentManagement from "./pages/TournamentManagement";
import TournamentResults from "./pages/TournamentResults";
import AdminSupport from "./pages/AdminSupport";
import SecurityManagement from "./pages/SecurityManagement";
import AdminSessionManagement from "./pages/AdminSessionManagement";

import {
  clearAdminSession,
  getAdminAuthApiBase,
  getAdminToken,
  isAdminLoggedIn,
} from "./utils/auth";
import {
  applyServiceWorkerUpdate,
  useOnlineStatus,
} from "./utils/pwa";

import "./styles/theme.css";

const API_URL = getAdminAuthApiBase();

const ProtectedApp = () => {
  const navigate = useNavigate();

  useEffect(() => {
    const token = getAdminToken();

    if (!token) {
      clearAdminSession();
      navigate("/admin-login", { replace: true });
      return;
    }

    let isChecking = false;
    let isMounted = true;
    const controller = new AbortController();

    const verifySession = async () => {
      if (isChecking || !isMounted) return;
      if (document.visibilityState === "hidden") return;
      if (navigator.onLine === false) return;

      isChecking = true;

      try {
        await axios.get(`${API_URL}/admin/verify`, {
          headers: {
            Authorization: `Bearer ${token}`,
          },
          timeout: 20000,
          signal: controller.signal,
        });
      } catch (error) {
        if (!isMounted || axios.isCancel(error) || error.name === "CanceledError") {
          return;
        }

        if (
          error.response?.status === 401 ||
          error.response?.status === 403
        ) {
          clearAdminSession();
          navigate("/admin-login", { replace: true });
        }
      } finally {
        isChecking = false;
      }
    };

    verifySession();

    const interval = setInterval(verifySession, 15000);

    const handleResume = () => {
      if (document.visibilityState === "visible") {
        verifySession();
      }
    };

    document.addEventListener("visibilitychange", handleResume);
    window.addEventListener("focus", handleResume);
    window.addEventListener("online", verifySession);

    return () => {
      isMounted = false;
      controller.abort();
      clearInterval(interval);
      document.removeEventListener("visibilitychange", handleResume);
      window.removeEventListener("focus", handleResume);
      window.removeEventListener("online", verifySession);
    };
  }, [navigate]);

  if (!isAdminLoggedIn()) {
    return <Navigate to="/admin-login" replace />;
  }

  return <AdminLayout />;
};

const AdminLayout = () => {
  const location = useLocation();
  const isOnline = useOnlineStatus();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [swRegistration, setSwRegistration] = useState(null);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        setMobileMenuOpen(false);
      }
    };

    const handleSwUpdate = (event) => {
      if (event.detail) {
        setSwRegistration(event.detail);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("ca-sw-update", handleSwUpdate);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("ca-sw-update", handleSwUpdate);
    };
  }, []);

  const closeMenu = useCallback(() => setMobileMenuOpen(false), []);
  const toggleMenu = useCallback(() => setMobileMenuOpen((prev) => !prev), []);

  return (
    <div className="app-root">
      <div
        className={`ca-drawer-backdrop ${
          mobileMenuOpen ? "ca-drawer-backdrop--open" : ""
        }`}
        onClick={closeMenu}
        aria-hidden="true"
      />

      <Sidebar isOpen={mobileMenuOpen} onClose={closeMenu} />

      <div className="app-main">
        <Topbar onMenuToggle={toggleMenu} />

        <OnlineStatusBanner isOnline={isOnline} />
        <ServiceWorkerUpdateBanner
          registration={swRegistration}
          onDismiss={() => setSwRegistration(null)}
          onUpdate={() => applyServiceWorkerUpdate(swRegistration)}
        />

        <main className="app-content">
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/dashboard" element={<Navigate to="/" replace />} />
            <Route path="/register-users" element={<RegisterUsers />} />
            <Route path="/security-management" element={<SecurityManagement />} />
            <Route path="/admin-sessions" element={<AdminSessionManagement />} />
            <Route path="/tournament-management" element={<TournamentManagement />} />
            <Route path="/tournament-results" element={<TournamentResults />} />
            <Route path="/support" element={<AdminSupport />} />
            <Route path="/rooms" element={<RoomManagement />} />
            <Route path="/tdm-joins" element={<TdmJoins />} />
            <Route path="/deposit-users" element={<DepositUsers />} />
            <Route path="/withdraw-requests" element={<WithdrawRequests />} />
            <Route path="/user-bank-details" element={<UserBankDetails />} />
            <Route path="/user-bank-details/:userId" element={<UserBankDetails />} />
            <Route path="/tournament/:id" element={<AdminTournamentDetail />} />
            <Route path="/settings" element={<Settings />} />

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
    </div>
  );
};

function App() {
  return (
    <Router>
      <Routes>
        <Route path="/admin-login" element={<AdminLogin />} />
        <Route path="/*" element={<ProtectedApp />} />
      </Routes>
    </Router>
  );
}

export default App;
