import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useNavigate, useParams } from "react-router-dom";
import axios from "axios";
import CardStat from "../components/CardStat";
import ConfirmModal from "../components/ConfirmModal";
import {
  IconAlert,
  IconClose,
  IconMedal,
  IconRefresh,
  IconSearch,
  IconShield,
  IconSwords,
  IconTrophy,
  IconUsers,
} from "../components/Icons";
import { getAdminToken, logoutAdmin } from "../utils/auth";
import { useOnlineStatus } from "../utils/pwa";
import { formatINR, useDebounce } from "../utils/security";
import {
  SOLO_COMMISSION_PERCENT,
  calculateSoloPayouts,
  isSoloDynamicMode,
} from "../utils/soloPrize";
import "./AdminTournamentDetail.css";

const ADMIN_API_BASE =
  window.location.hostname === "localhost" ||
  window.location.hostname === "127.0.0.1"
    ? "http://localhost:5004"
    : "https://bgmi-admin-dashboard-server-5004.onrender.com";

const getAdminAuthConfig = () => {
  const token = getAdminToken();
  return {
    headers: {
      Authorization: token ? `Bearer ${token}` : "",
    },
  };
};

const safeNumber = (value, fallback = 0) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

const getPerKill = (tournament) =>
  Math.max(0, safeNumber(tournament?.per_kill ?? tournament?.perKill ?? 0));

const getWinnerPrize = (tournament) =>
  Math.max(
    0,
    safeNumber(
      tournament?.winner_prize ??
        tournament?.winnerPrize ??
        tournament?.prize_pool ??
        tournament?.prizePool ??
        0
    )
  );

const getMaxSlots = (tournament) => {
  const slots = safeNumber(
    tournament?.max_slots ?? tournament?.maxSlots ?? tournament?.slots ?? 50
  );
  return slots > 0 ? Math.floor(slots) : 50;
};

const normalizeResult = (result) => ({
  kills: Math.max(0, Math.floor(safeNumber(result?.kills, 0))),
  isWinner: Boolean(result?.is_winner),
  killAmount: safeNumber(result?.kill_amount, 0),
  winnerPrize: safeNumber(result?.winner_prize, 0),
  totalWinning: safeNumber(result?.total_winning, 0),
  status: result?.status || "",
});

const isSettledTournament = (tournament) => {
  const status = String(tournament?.status || "").toLowerCase();

  return (
    tournament?.settled === true ||
    tournament?.is_settled === true ||
    tournament?.results_settled === true ||
    tournament?.resultsSettled === true ||
    tournament?.settlement_completed === true ||
    status === "settled" ||
    status === "paid"
  );
};

const hasPaidResults = (results) =>
  results.some((result) => {
    const status = String(
      result?.status || result?.result_status || ""
    ).toLowerCase();
    return status === "paid" || status === "settled";
  });

const AdminTournamentDetail = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const isOnline = useOnlineStatus();

  const [tournament, setTournament] = useState(null);
  const [users, setUsers] = useState([]);
  const [results, setResults] = useState({});
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 200);

  const [loading, setLoading] = useState(true);
  const [actionId, setActionId] = useState("");
  const [savingResults, setSavingResults] = useState(false);
  const [settling, setSettling] = useState(false);

  const [message, setMessage] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const [resultSystemAvailable, setResultSystemAvailable] = useState(false);
  const [serverResultsLocked, setServerResultsLocked] = useState(false);
  const [confirmAction, setConfirmAction] = useState(null);

  const saveResultsLock = useRef(false);
  const settlementLock = useRef(false);

  const loadData = useCallback(async () => {
    if (!id) {
      setLoading(false);
      return;
    }

    if (navigator.onLine === false) {
      setLoading(false);
      setErrorMsg("Offline mode — connect to load tournament details.");
      return;
    }

    setLoading(true);

    try {
      setErrorMsg("");

      const response = await axios.get(
        `${ADMIN_API_BASE}/admin/tournament-joins/${encodeURIComponent(id)}`,
        {
          ...getAdminAuthConfig(),
          timeout: 10000,
        }
      );

      const data = response.data || {};
      const incomingUsers = Array.isArray(data.users) ? data.users : [];
      const incomingResults = Array.isArray(data.results) ? data.results : [];

      setResultSystemAvailable(data.resultSystemAvailable !== false);

      const locked =
        hasPaidResults(incomingResults) ||
        isSettledTournament(data.tournament || {});
      setServerResultsLocked(locked);

      const resultMap = {};
      incomingResults.forEach((result) => {
        resultMap[String(result.join_id)] = normalizeResult(result);
      });

      const mergedUsers = incomingUsers.map((user) => {
        const saved = resultMap[String(user.id)];

        return {
          ...user,
          resultStatus: saved?.status || "",
          kills:
            saved?.kills ??
            Math.max(0, Math.floor(safeNumber(user.kills, 0))),
          isWinner:
            saved?.isWinner ??
            (Boolean(user.is_winner) || user.status === "winner"),
          killAmount: saved?.killAmount ?? 0,
          winnerPrize: saved?.winnerPrize ?? 0,
          totalWinning: saved?.totalWinning ?? 0,
        };
      });

      setTournament(data.tournament || {});
      setUsers(mergedUsers);

      const nextDraft = {};
      mergedUsers.forEach((user) => {
        nextDraft[user.id] = {
          kills: Math.max(0, Math.floor(safeNumber(user.kills, 0))),
          isWinner: Boolean(user.isWinner),
        };
      });
      setResults(nextDraft);
    } catch (error) {
      if (error?.response?.status === 401 || error?.response?.status === 403) {
        logoutAdmin(navigate);
        return;
      }

      setErrorMsg(
        error?.response?.data?.error ||
          error?.response?.data?.message ||
          "Unable to load tournament data."
      );
    } finally {
      setLoading(false);
    }
  }, [id, navigate]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const isSolo = isSoloDynamicMode(tournament || {});
  const perKill = isSolo ? 0 : getPerKill(tournament);
  const winnerPrize = isSolo ? 0 : getWinnerPrize(tournament);
  const maxSlots = getMaxSlots(tournament);

  const entryFee = safeNumber(
    tournament?.entry_fee ?? tournament?.entryFee ?? 0
  );
  const prizePool = safeNumber(
    tournament?.prize_pool ?? tournament?.prizePool ?? 0
  );

  const activeUsers = useMemo(
    () =>
      users.filter(
        (user) => String(user.status || "").toLowerCase() !== "rejected"
      ),
    [users]
  );

  const approvedUsers = useMemo(
    () =>
      activeUsers.filter((user) =>
        ["approved", "winner", "loser"].includes(
          String(user.status || "").toLowerCase()
        )
      ),
    [activeUsers]
  );

  const filteredUsers = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (user) =>
        String(user.player_name || "").toLowerCase().includes(q) ||
        String(user.profile_name || "").toLowerCase().includes(q) ||
        String(user.bgmi_id || "").toLowerCase().includes(q) ||
        String(user.profile_id || "").toLowerCase().includes(q)
    );
  }, [users, debouncedSearch]);

  const winnerId = useMemo(() => {
    const winner = activeUsers.find((user) => results[user.id]?.isWinner);
    return winner?.id || "";
  }, [activeUsers, results]);

  const winnerName = useMemo(() => {
    if (!winnerId) return "Not selected";
    return (
      activeUsers.find((user) => user.id === winnerId)?.player_name || "Unknown"
    );
  }, [activeUsers, winnerId]);

  const soloCalc = useMemo(() => {
    if (!isSolo) return null;
    const paidCollection = activeUsers.reduce((sum, u) => {
      const fee = safeNumber(u.entry_fee_paid ?? u.entry_fee, entryFee);
      return sum + fee;
    }, 0);
    return calculateSoloPayouts(paidCollection, activeUsers.length);
  }, [isSolo, activeUsers, entryFee]);

  const previewTotal = useMemo(
    () =>
      isSolo
        ? soloCalc?.sumPrizes || 0
        : activeUsers.reduce((total, user) => {
            const draft = results[user.id] || {};
            const kills = Math.max(0, Math.floor(safeNumber(draft.kills, 0)));
            return total + kills * perKill + (draft.isWinner ? winnerPrize : 0);
          }, 0),
    [isSolo, soloCalc, activeUsers, results, perKill, winnerPrize]
  );

  const paidAlready = useMemo(
    () =>
      users.some((user) => {
        const status = String(user.resultStatus || "").toLowerCase();
        return status === "paid" || status === "settled";
      }),
    [users]
  );

  const resultsLocked = paidAlready || serverResultsLocked;

  const updatePlayerDraft = (userId, patch) => {
    if (resultsLocked) return;

    setResults((prev) => ({
      ...prev,
      [userId]: {
        kills: Math.max(0, Math.floor(safeNumber(prev[userId]?.kills, 0))),
        isWinner: Boolean(prev[userId]?.isWinner),
        ...patch,
      },
    }));
  };

  const selectWinner = (userId) => {
    if (resultsLocked) return;

    setResults((prev) => {
      const next = { ...prev };
      Object.keys(next).forEach((key) => {
        next[key] = { ...next[key], isWinner: false };
      });
      if (next[userId]) {
        next[userId] = { ...next[userId], isWinner: true };
      }
      return next;
    });
  };

  const updateJoinStatus = async (userId, status) => {
    if (!isOnline) {
      setErrorMsg("Offline mode — connect to approve or reject players.");
      return;
    }

    const actionKey = `${status}:${userId}`;
    setActionId(actionKey);
    setMessage("");
    setErrorMsg("");

    try {
      const endpoint =
        status === "approved"
          ? "approve"
          : status === "rejected"
          ? "reject"
          : "";
      if (!endpoint) return;

      const response = await axios.put(
        `${ADMIN_API_BASE}/admin/tournament-joins/${encodeURIComponent(
          id
        )}/${endpoint}`,
        { userId },
        { ...getAdminAuthConfig(), timeout: 10000 }
      );

      const updatedJoin = response.data?.join;

      setUsers((prev) =>
        prev.map((user) =>
          user.id === userId
            ? { ...user, ...(updatedJoin || {}), status }
            : user
        )
      );

      setMessage(
        status === "approved"
          ? "Player approved successfully."
          : "Player rejected successfully."
      );
    } catch (error) {
      if (error?.response?.status === 401 || error?.response?.status === 403) {
        logoutAdmin(navigate);
        return;
      }
      setErrorMsg(
        error?.response?.data?.error ||
          error?.response?.data?.message ||
          `Unable to ${status === "approved" ? "approve" : "reject"} player.`
      );
    } finally {
      setActionId("");
    }
  };

  const handleDelete = async (userId) => {
    if (resultsLocked) {
      setErrorMsg("Players with paid results cannot be deleted.");
      return;
    }
    if (!isOnline) {
      setErrorMsg("Offline mode — connect to delete player records.");
      return;
    }

    setActionId(`delete:${userId}`);
    setMessage("");
    setErrorMsg("");

    try {
      await axios.delete(
        `${ADMIN_API_BASE}/admin/tournament-joins/${encodeURIComponent(id)}`,
        {
          ...getAdminAuthConfig(),
          data: { userId },
          timeout: 10000,
        }
      );

      setUsers((prev) => prev.filter((user) => user.id !== userId));
      setResults((prev) => {
        const next = { ...prev };
        delete next[userId];
        return next;
      });

      setMessage("Player join record deleted.");
    } catch (error) {
      if (error?.response?.status === 401 || error?.response?.status === 403) {
        logoutAdmin(navigate);
        return;
      }
      setErrorMsg(
        error?.response?.data?.error ||
          error?.response?.data?.message ||
          "Unable to delete player record."
      );
    } finally {
      setActionId("");
    }
  };

  const saveResults = async () => {
    if (saveResultsLock.current || !isOnline) return;

    if (!resultSystemAvailable) {
      setErrorMsg("Result system is not configured in the backend database.");
      return;
    }

    if (!activeUsers.length) {
      setErrorMsg("No active players found for this tournament.");
      return;
    }

    if (resultsLocked) {
      setMessage(
        "This tournament is already settled. Paid results cannot be edited."
      );
      setErrorMsg("");
      return;
    }

    saveResultsLock.current = true;
    setSavingResults(true);
    setMessage("");
    setErrorMsg("");

    try {
      const latestResponse = await axios.get(
        `${ADMIN_API_BASE}/admin/tournament-joins/${encodeURIComponent(id)}`,
        { ...getAdminAuthConfig(), timeout: 10000 }
      );

      const latestData = latestResponse.data || {};
      const latestResults = Array.isArray(latestData.results)
        ? latestData.results
        : [];
      const latestTournament = latestData.tournament || {};

      if (
        hasPaidResults(latestResults) ||
        isSettledTournament(latestTournament)
      ) {
        setServerResultsLocked(true);
        setMessage(
          "This tournament is already settled. Paid results cannot be edited."
        );
        setErrorMsg("");
        await loadData();
        return;
      }

      const selectedWinners = activeUsers.filter(
        (user) => results[user.id]?.isWinner
      );

      if (winnerPrize > 0 && selectedWinners.length !== 1) {
        setErrorMsg("Please select exactly 1 winner before saving.");
        return;
      }

      const payload = activeUsers.map((user) => ({
        joinId: user.id,
        kills: Math.max(0, Math.floor(safeNumber(results[user.id]?.kills, 0))),
        isWinner: Boolean(results[user.id]?.isWinner),
      }));

      const response = await axios.post(
        `${ADMIN_API_BASE}/admin/tournament-results/${encodeURIComponent(
          id
        )}/save`,
        { results: payload },
        { ...getAdminAuthConfig(), timeout: 15000 }
      );

      const savedResults = Array.isArray(response.data?.results)
        ? response.data.results
        : [];

      setUsers((prev) =>
        prev.map((user) => {
          const saved = savedResults.find(
            (item) => String(item.join_id) === String(user.id)
          );
          if (!saved) return user;

          return {
            ...user,
            kills: safeNumber(saved.kills),
            isWinner: Boolean(saved.is_winner),
            killAmount: safeNumber(saved.kill_amount),
            winnerPrize: safeNumber(saved.winner_prize),
            totalWinning: safeNumber(saved.total_winning),
            resultStatus: saved.status || "pending",
          };
        })
      );

      setMessage(
        `Results saved successfully. Total payout: ${formatINR(
          response.data?.totalWinning || 0
        )}`
      );
    } catch (error) {
      const serverError =
        error?.response?.data?.error || error?.response?.data?.message || "";

      if (
        error?.response?.status === 400 &&
        /already settled|paid results cannot be edited/i.test(serverError)
      ) {
        setServerResultsLocked(true);
        await loadData();
        setMessage(
          "This tournament is already settled. Paid results cannot be edited."
        );
        setErrorMsg("");
        return;
      }

      setErrorMsg(serverError || "Unable to save results.");
    } finally {
      saveResultsLock.current = false;
      setSavingResults(false);
    }
  };

  const settleWinning = () => {
    if (settlementLock.current || !isOnline) return;

    if (!resultSystemAvailable) {
      setErrorMsg("Result system is not configured in the backend database.");
      return;
    }

    if (resultsLocked) {
      setErrorMsg("Winnings for this tournament have already been settled.");
      return;
    }

    const hasPendingResults = users.some(
      (user) => String(user.resultStatus || "").toLowerCase() === "pending"
    );

    if (!hasPendingResults) {
      setErrorMsg("Please save and calculate results before crediting winnings.");
      return;
    }

    setConfirmAction({
      type: "settle",
      title: "Credit Tournament Winnings?",
      description: `Selected players will be credited ${formatINR(
        previewTotal
      )} in total directly to their wallets. This payout executes once and locks the tournament.`,
    });
  };

  const confirmPendingAction = async () => {
    if (!confirmAction) return;
    const action = confirmAction;
    setConfirmAction(null);

    if (action.type === "delete") {
      await handleDelete(action.userId);
      return;
    }

    if (action.type === "settle") {
      if (settlementLock.current || !isOnline) return;

      settlementLock.current = true;
      setSettling(true);
      setMessage("");
      setErrorMsg("");

      try {
        const response = await axios.post(
          `${ADMIN_API_BASE}/admin/tournament-results/${encodeURIComponent(
            id
          )}/settle`,
          {},
          { ...getAdminAuthConfig(), timeout: 20000 }
        );

        setMessage(
          `Winnings settled successfully. ${
            response.data?.paidCount ?? 0
          } player(s) paid, total ${formatINR(response.data?.totalPaid || 0)}.`
        );

        await loadData();
      } catch (error) {
        if (error?.response?.status === 401 || error?.response?.status === 403) {
          logoutAdmin(navigate);
          return;
        }
        setErrorMsg(
          error?.response?.data?.error ||
            error?.response?.data?.message ||
            "Unable to credit tournament winnings."
        );
      } finally {
        settlementLock.current = false;
        setSettling(false);
      }
    }
  };

  if (loading) {
    return (
      <div className="page ca-td-page">
        <div className="ca-panel">
          <div className="ca-skeleton ca-skeleton-row" />
          <div className="ca-skeleton ca-skeleton-row" />
          <div className="ca-skeleton ca-skeleton-row" />
        </div>
      </div>
    );
  }

  if (!tournament) {
    return (
      <div className="page ca-td-page">
        <div className="ca-panel ca-empty-state">
          <h4>Tournament Not Found</h4>
          <p>{errorMsg || "This tournament record could not be located."}</p>
          <div style={{ marginTop: 16 }}>
            <button
              type="button"
              className="btn-primary"
              onClick={() => navigate("/tournament-management")}
            >
              Back to Tournaments
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page ca-td-page">
      <div className="page-header">
        <div>
          <div className="ca-td-breadcrumb">
            <button
              type="button"
              className="btn-secondary ca-td-back-btn"
              onClick={() => navigate("/tournament-management")}
            >
              Back to Tournaments
            </button>
            <span className="ca-badge ca-badge--neutral mono">
              ID #{tournament.id || id}
            </span>
            <span
              className={`ca-badge ${
                tournament.is_visible === false
                  ? "ca-badge--danger"
                  : "ca-badge--success"
              }`}
            >
              {tournament.is_visible === false ? "Hidden" : "Visible"}
            </span>
          </div>
          <h2 className="page-title">{tournament.name || "BGMI Tournament"}</h2>
          <p className="page-subtitle">
            {tournament.mode || "Classic"} · {tournament.map || "Erangel"} ·{" "}
            {tournament.teamType || tournament.team_type || "BGMI"} · Status:{" "}
            {tournament.status || "Scheduled"}
          </p>
        </div>

        <div className="page-header-actions">
          <button
            type="button"
            className="btn-refresh"
            onClick={loadData}
            disabled={loading || savingResults || settling || !isOnline}
          >
            <IconRefresh size={15} />
            <span>Refresh Data</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="alert alert-error" role="alert">
          <IconAlert size={16} />
          <div style={{ flex: 1 }}>{errorMsg}</div>
          <button
            type="button"
            className="ca-icon-btn"
            onClick={() => setErrorMsg("")}
            aria-label="Dismiss error"
          >
            <IconClose size={14} />
          </button>
        </div>
      )}

      {message && (
        <div className="alert alert-success" role="status">
          <div style={{ flex: 1 }}>{message}</div>
          <button
            type="button"
            className="ca-icon-btn"
            onClick={() => setMessage("")}
            aria-label="Dismiss message"
          >
            <IconClose size={14} />
          </button>
        </div>
      )}

      {resultsLocked && (
        <div className="alert alert-info" role="status">
          <IconShield size={16} />
          <div>
            <strong>Results Locked:</strong> This tournament has already been
            settled. Paid payouts cannot be modified or credited again.
          </div>
        </div>
      )}

      {!resultSystemAvailable && (
        <div className="alert alert-warning" role="alert">
          <IconAlert size={16} />
          <div>
            Result calculation service is currently unavailable in the backend database.
          </div>
        </div>
      )}

      <div className="stat-grid">
        {isSolo ? (
          <>
            <CardStat
              label="Total Reward Points"
              value={formatINR(soloCalc?.pool || 0)}
              subtitle={`Entry Fee: ${formatINR(entryFee)} · Collection: ${formatINR(
                soloCalc?.collection || 0
              )}`}
              accent="crimson"
              icon={IconTrophy}
            />
            <CardStat
              label="Commission"
              value={`${SOLO_COMMISSION_PERCENT}%`}
              subtitle={`Est. ${formatINR(soloCalc?.commission || 0)}`}
              accent="amber"
              icon={IconShield}
            />
            <CardStat
              label="Paid Ranks"
              value={`Top ${soloCalc?.usedCount || 0}`}
              subtitle="Ranks 11+ receive ₹0"
              accent="green"
              icon={IconMedal}
            />
            <CardStat
              label="Slots Filled"
              value={`${users.length}/${maxSlots}`}
              subtitle={`${Math.min(
                100,
                Math.round((users.length / maxSlots) * 100)
              )}% capacity`}
              accent="crimson"
              icon={IconUsers}
            />
          </>
        ) : (
          <>
            <CardStat
              label="Prize Pool"
              value={formatINR(prizePool)}
              subtitle={`Entry Fee: ${formatINR(entryFee)}`}
              accent="crimson"
              icon={IconTrophy}
            />
            <CardStat
              label="Per Kill"
              value={formatINR(perKill)}
              subtitle="Reward per elimination"
              accent="amber"
              icon={IconSwords}
            />
            <CardStat
              label="Winner Prize"
              value={formatINR(winnerPrize)}
              subtitle={`Winner: ${winnerName}`}
              accent="green"
              icon={IconMedal}
            />
            <CardStat
              label="Slots Filled"
              value={`${users.length}/${maxSlots}`}
              subtitle={`${Math.min(
                100,
                Math.round((users.length / maxSlots) * 100)
              )}% capacity`}
              accent="crimson"
              icon={IconUsers}
            />
          </>
        )}
      </div>

      <div className="ca-panel ca-td-settlement-bar">
        {isSolo ? (
          <>
            <div>
              <h3>Solo Dynamic Manual Payouts</h3>
              <p className="page-subtitle">
                Per-kill payout is removed for Solo mode. Use the Results &amp; Payouts page to pay winners rank by rank or manually cancel &amp; refund.
              </p>
            </div>
            <div className="ca-td-settlement-actions">
              <button
                type="button"
                className="btn-primary"
                onClick={() => navigate("/tournament-results")}
              >
                Open Results &amp; Payouts
              </button>
            </div>
          </>
        ) : (
          <>
            <div>
              <h3>Match Payout Controls</h3>
              <p className="page-subtitle">
                Formula: (Kills × {formatINR(perKill)}) + Winner Prize ({formatINR(winnerPrize)}). Preview Total:{" "}
                <strong className="tabular-nums" style={{ color: "#ffffff" }}>
                  {formatINR(previewTotal)}
                </strong>
              </p>
            </div>

            <div className="ca-td-settlement-actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={saveResults}
                disabled={
                  savingResults ||
                  settling ||
                  resultsLocked ||
                  !resultSystemAvailable ||
                  !isOnline
                }
              >
                {savingResults
                  ? "Saving..."
                  : resultsLocked
                  ? "Results Locked"
                  : "Save / Calculate"}
              </button>

              <button
                type="button"
                className="btn-primary"
                onClick={settleWinning}
                disabled={
                  settling ||
                  savingResults ||
                  resultsLocked ||
                  !resultSystemAvailable ||
                  !isOnline
                }
              >
                {settling
                  ? "Crediting..."
                  : resultsLocked
                  ? "Winnings Paid"
                  : "Credit Winnings"}
              </button>
            </div>
          </>
        )}
      </div>

      <div className="ca-toolbar">
        <div className="ca-search-box">
          <span className="ca-search-icon">
            <IconSearch size={16} />
          </span>
          <input
            type="search"
            className="ca-search-input"
            placeholder="Search player name, BGMI ID, or profile ID..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search joined players"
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

        <div className="ca-td-counts tabular-nums">
          <span>Active: {activeUsers.length}</span>
          <span>Approved: {approvedUsers.length}</span>
          <span>Total: {users.length}</span>
        </div>
      </div>

      <div className="table-container">
        <table className="data-table ca-td-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Player</th>
              <th>BGMI ID</th>
              <th>Profile ID</th>
              <th>Status</th>
              {!isSolo && (
                <>
                  <th>Kills</th>
                  <th>Kill Payout</th>
                  <th>Winner</th>
                  <th>Total Winning</th>
                </>
              )}
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {filteredUsers.length === 0 ? (
              <tr>
                <td colSpan={isSolo ? "6" : "10"}>
                  <div className="ca-empty-state">
                    <h4>No Players Found</h4>
                    <p>
                      {search
                        ? "Try clearing your search filter."
                        : "No players have joined this tournament yet."}
                    </p>
                  </div>
                </td>
              </tr>
            ) : (
              filteredUsers.map((user, index) => {
                const draft = results[user.id] || { kills: 0, isWinner: false };
                const kills = Math.max(0, Math.floor(safeNumber(draft.kills, 0)));
                const killAmount = kills * perKill;
                const winnerAmount = draft.isWinner ? winnerPrize : 0;
                const totalWinning = killAmount + winnerAmount;

                const busy =
                  actionId === `approved:${user.id}` ||
                  actionId === `rejected:${user.id}` ||
                  actionId === `delete:${user.id}`;

                const status = String(user.status || "registered").toLowerCase();
                const isRejected = status === "rejected";

                const statusBadge =
                  status === "approved" || status === "winner"
                    ? "ca-badge--success"
                    : status === "rejected"
                    ? "ca-badge--danger"
                    : "ca-badge--warning";

                return (
                  <tr
                    key={user.id}
                    className={!isSolo && draft.isWinner ? "ca-td-winner-row" : ""}
                  >
                    <td className="mono tabular-nums">
                      {String(index + 1).padStart(2, "0")}
                    </td>

                    <td>
                      <div className="ca-td-player">
                        <strong>{user.player_name || "Unknown"}</strong>
                        <small>{user.profile_name || "No profile name"}</small>
                      </div>
                    </td>

                    <td className="mono">{user.bgmi_id || "—"}</td>
                    <td className="mono">{user.profile_id || "—"}</td>

                    <td>
                      <div className="ca-td-status-stack">
                        <span className={`ca-badge ${statusBadge}`}>
                          {user.status || "Registered"}
                        </span>
                        {user.resultStatus === "paid" && (
                          <span className="ca-badge ca-badge--success">PAID</span>
                        )}
                      </div>
                    </td>

                    {!isSolo && (
                      <>
                        <td>
                          <input
                            className="ca-input ca-td-kills-input tabular-nums"
                            type="number"
                            min="0"
                            step="1"
                            value={draft.kills}
                            onChange={(event) =>
                              updatePlayerDraft(user.id, {
                                kills: Math.max(
                                  0,
                                  Math.floor(safeNumber(event.target.value, 0))
                                ),
                              })
                            }
                            disabled={
                              resultsLocked ||
                              isRejected ||
                              savingResults ||
                              settling ||
                              !isOnline
                            }
                            aria-label={`Kills for ${user.player_name || "player"}`}
                          />
                        </td>

                        <td className="tabular-nums">{formatINR(killAmount)}</td>

                        <td>
                          <button
                            type="button"
                            className={`ca-td-sm-btn ${
                              draft.isWinner ? "btn-primary" : "btn-secondary"
                            }`}
                            onClick={() => selectWinner(user.id)}
                            disabled={
                              resultsLocked ||
                              isRejected ||
                              savingResults ||
                              settling ||
                              !isOnline
                            }
                          >
                            {draft.isWinner ? "Winner" : "Select"}
                          </button>
                        </td>

                        <td>
                          <strong className="tabular-nums ca-td-win-amt">
                            {formatINR(totalWinning)}
                          </strong>
                        </td>
                      </>
                    )}

                    <td>
                      <div className="ca-td-row-actions">
                        <button
                          type="button"
                          className="btn-success ca-td-sm-btn"
                          onClick={() => updateJoinStatus(user.id, "approved")}
                          disabled={
                            busy ||
                            settling ||
                            resultsLocked ||
                            !isOnline ||
                            ["approved", "winner", "loser", "rejected"].includes(
                              status
                            )
                          }
                        >
                          Approve
                        </button>

                        <button
                          type="button"
                          className="btn-secondary ca-td-sm-btn"
                          onClick={() => updateJoinStatus(user.id, "rejected")}
                          disabled={
                            busy ||
                            settling ||
                            resultsLocked ||
                            isRejected ||
                            !isOnline
                          }
                        >
                          Reject
                        </button>

                        <button
                          type="button"
                          className="btn-danger ca-td-sm-btn"
                          onClick={() =>
                            setConfirmAction({
                              type: "delete",
                              userId: user.id,
                              title: "Delete Player Join?",
                              description: `Remove ${
                                user.player_name || "this player"
                              } from this tournament? This action cannot be undone.`,
                            })
                          }
                          disabled={
                            busy || settling || resultsLocked || !isOnline
                          }
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <ConfirmModal
        open={Boolean(confirmAction)}
        title={confirmAction?.title || "Confirm"}
        message={confirmAction?.description}
        confirmLabel={
          confirmAction?.type === "settle"
            ? "Confirm & Credit"
            : "Delete Player"
        }
        variant={confirmAction?.type === "settle" ? "primary" : "danger"}
        loading={settling || Boolean(actionId)}
        onConfirm={confirmPendingAction}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
};

export default AdminTournamentDetail;
