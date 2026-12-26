import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import CardStat from "../components/CardStat";
import ConfirmModal from "../components/ConfirmModal";
import {
  IconAlert,
  IconClose,
  IconMedal,
  IconRefresh,
  IconSearch,
  IconTrophy,
  IconUsers,
} from "../components/Icons";
import {
  getAdminToken,
  getTournamentApiBase,
  logoutAdmin,
} from "../utils/auth";
import { useOnlineStatus } from "../utils/pwa";
import { formatINR, useDebounce } from "../utils/security";
import "./TournamentResults.css";

const API_BASE = getTournamentApiBase();

const getTournamentId = (t) => t?.tournament_id || t?.id || "";
const getTournamentName = (t) =>
  t?.tournament_name || t?.name || "Unnamed Tournament";
const getTournamentStatus = (t) =>
  t?.tournament_status || t?.status || "Draft";
const normalizeStatus = (value) => String(value || "").trim().toLowerCase();

const formatStatus = (value) => {
  if (!value) return "Not Started";
  return String(value)
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
};

const toNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

function getIndiaDate() {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value])
  );
  return `${values.year}-${values.month}-${values.day}`;
}

const isEligibleForResults = (tournament) => {
  const today = getIndiaDate();
  const tournamentDate = String(tournament?.date || "").slice(0, 10);
  const status = normalizeStatus(getTournamentStatus(tournament));
  return (
    tournamentDate === today &&
    (status === "live" || status === "completed")
  );
};

const getMatchType = (tournament) => {
  const value = String(
    tournament?.match_type || tournament?.type || "Classic"
  ).toLowerCase();
  return value.includes("tdm") ? "TDM" : "Classic";
};

const getBgmiName = (player) =>
  player?.bgmi_name ||
  player?.player_bgmi_name ||
  player?.bgmiName ||
  player?.player_name ||
  "Unknown Player";

const getBgmiId = (player) =>
  player?.bgmi_id || player?.player_bgmi_id || player?.bgmiId || "N/A";

const getProfileId = (player) =>
  player?.profile_id ||
  player?.user_profile_id ||
  player?.profileId ||
  "N/A";

const TournamentResults = () => {
  const navigate = useNavigate();
  const isOnline = useOnlineStatus();

  const [tournaments, setTournaments] = useState([]);
  const [selectedTournament, setSelectedTournament] = useState(null);
  const [players, setPlayers] = useState([]);
  const [playerSearch, setPlayerSearch] = useState("");
  const debouncedSearch = useDebounce(playerSearch, 200);

  const [loading, setLoading] = useState(true);
  const [playersLoading, setPlayersLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);

  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [confirmModal, setConfirmModal] = useState(null);

  const apiRequest = useCallback(
    async (endpoint, options = {}) => {
      const token = getAdminToken();

      if (!token) {
        logoutAdmin(navigate);
        throw new Error("Admin token missing. Please log in again.");
      }

      const headers = {
        Authorization: `Bearer ${token}`,
        ...options.headers,
      };

      if (options.body && !headers["Content-Type"]) {
        headers["Content-Type"] = "application/json";
      }

      const response = await fetch(`${API_BASE}${endpoint}`, {
        ...options,
        headers,
      });

      let data = {};
      try {
        data = await response.json();
      } catch {
        data = {};
      }

      if (response.status === 401 || response.status === 403) {
        logoutAdmin(navigate);
        throw new Error(
          "Admin session expired or unauthorized. Please log in again."
        );
      }

      if (!response.ok) {
        throw new Error(
          data.error ||
            data.message ||
            `Request failed with status ${response.status}`
        );
      }

      return data;
    },
    [navigate]
  );

  const fetchTournaments = useCallback(async () => {
    if (navigator.onLine === false) {
      setLoading(false);
      setError("Offline mode — reconnect to load today's live tournaments.");
      return [];
    }

    try {
      setLoading(true);
      setError("");

      const data = await apiRequest("/api/admin/tournaments");
      const allTournaments = Array.isArray(data.tournaments)
        ? data.tournaments
        : [];
      const eligibleTournaments = allTournaments.filter(isEligibleForResults);

      setTournaments(eligibleTournaments);

      setSelectedTournament((previous) => {
        if (!eligibleTournaments.length) return null;
        if (!previous) return eligibleTournaments[0];

        const previousId = getTournamentId(previous);
        return (
          eligibleTournaments.find(
            (item) => String(getTournamentId(item)) === String(previousId)
          ) || eligibleTournaments[0]
        );
      });

      return eligibleTournaments;
    } catch (err) {
      setError(err.message || "Failed to load tournaments.");
      setTournaments([]);
      setSelectedTournament(null);
      return [];
    } finally {
      setLoading(false);
    }
  }, [apiRequest]);

  useEffect(() => {
    fetchTournaments();
  }, [fetchTournaments]);

  const loadPlayersAgain = useCallback(
    async (id) => {
      if (!id) return null;
      return await apiRequest(
        `/api/admin/tournaments/${encodeURIComponent(id)}/players`
      );
    },
    [apiRequest]
  );

  const selectedTournamentId = getTournamentId(selectedTournament);

  useEffect(() => {
    const id = selectedTournamentId;
    if (!id) {
      setPlayers([]);
      setPlayersLoading(false);
      return undefined;
    }

    let cancelled = false;

    const loadPlayers = async () => {
      try {
        setPlayersLoading(true);
        setError("");
        setPlayers([]);

        const data = await loadPlayersAgain(id);
        if (cancelled) return;

        setPlayers(Array.isArray(data.players) ? data.players : []);

        if (data.tournament) {
          setSelectedTournament((previous) => {
            if (String(getTournamentId(previous)) !== String(id)) {
              return previous;
            }
            return { ...previous, ...data.tournament };
          });
        }
      } catch (err) {
        if (!cancelled) {
          setPlayers([]);
          setError(err.message || "Failed to load registered players.");
        }
      } finally {
        if (!cancelled) setPlayersLoading(false);
      }
    };

    loadPlayers();

    return () => {
      cancelled = true;
    };
  }, [selectedTournamentId, loadPlayersAgain]);

  const reloadCurrentPlayers = async () => {
    const id = getTournamentId(selectedTournament);
    if (!id) return;

    const data = await loadPlayersAgain(id);
    if (String(getTournamentId(selectedTournament)) !== String(id)) return;

    setPlayers(Array.isArray(data.players) ? data.players : []);
    if (data.tournament) {
      setSelectedTournament((previous) => {
        if (String(getTournamentId(previous)) !== String(id)) {
          return previous;
        }
        return { ...previous, ...data.tournament };
      });
    }
  };

  const updatePlayer = (joinId, field, value) => {
    setPlayers((previous) =>
      previous.map((player) =>
        String(player.join_id) === String(joinId)
          ? { ...player, [field]: value }
          : player
      )
    );
  };

  const toggleWinner = (joinId, checked) => {
    setPlayers((previous) =>
      previous.map((player) =>
        String(player.join_id) === String(joinId)
          ? {
              ...player,
              is_winner: checked,
              winner_prize: checked ? player.winner_prize ?? 0 : 0,
            }
          : player
      )
    );
  };

  const tournamentId = getTournamentId(selectedTournament);
  const tournamentName = getTournamentName(selectedTournament);
  const tournamentStatus = getTournamentStatus(selectedTournament);
  const normalizedTournamentStatus = normalizeStatus(tournamentStatus);
  const isCompleted = normalizedTournamentStatus === "completed";
  const isCancelled = normalizedTournamentStatus === "cancelled";
  const matchType = getMatchType(selectedTournament);
  const isTDM = matchType === "TDM";

  const perKill = isTDM
    ? 0
    : toNumber(selectedTournament?.per_kill ?? selectedTournament?.perKill);

  const totalPlayers = players.length;

  const savedPlayers = useMemo(
    () =>
      players.filter((player) => {
        const status = normalizeStatus(player.status);
        return status !== "" && status !== "not_saved";
      }).length,
    [players]
  );

  const paidPlayers = useMemo(
    () =>
      players.filter((player) => normalizeStatus(player.status) === "paid")
        .length,
    [players]
  );

  const creditedAmount = useMemo(
    () =>
      players.reduce((total, player) => {
        if (normalizeStatus(player.status) !== "paid") return total;
        return total + toNumber(player.total_winning);
      }, 0),
    [players]
  );

  const totalDraftWinning = useMemo(
    () =>
      players.reduce((total, player) => {
        const killAmount = isTDM ? 0 : toNumber(player.kills) * perKill;
        const winnerPrize = player.is_winner
          ? toNumber(player.winner_prize)
          : 0;
        return total + killAmount + winnerPrize;
      }, 0),
    [players, perKill, isTDM]
  );

  const hasPaidResults = paidPlayers > 0;
  const editingLocked = isCompleted || isCancelled || hasPaidResults;

  const filteredPlayers = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    if (!q) return players;
    return players.filter(
      (p) =>
        getBgmiName(p).toLowerCase().includes(q) ||
        String(getBgmiId(p)).toLowerCase().includes(q) ||
        String(getProfileId(p)).toLowerCase().includes(q) ||
        String(p.player_name || "").toLowerCase().includes(q)
    );
  }, [players, debouncedSearch]);

  const validatePlayers = () => {
    if (!players.length) {
      throw new Error("No registered players available.");
    }

    for (const player of players) {
      const playerName = getBgmiName(player);

      if (!isTDM) {
        const kills = Number(player.kills);
        const rank =
          player.rank_position === "" ||
          player.rank_position === null ||
          player.rank_position === undefined
            ? null
            : Number(player.rank_position);

        if (!Number.isFinite(kills) || kills < 0 || !Number.isInteger(kills)) {
          throw new Error(`Invalid kills entered for ${playerName}.`);
        }

        if (
          rank !== null &&
          (!Number.isFinite(rank) || rank < 1 || !Number.isInteger(rank))
        ) {
          throw new Error(`Invalid rank entered for ${playerName}.`);
        }
      }

      const winnerPrize = Number(player.winner_prize || 0);
      if (
        player.is_winner &&
        (!Number.isFinite(winnerPrize) || winnerPrize < 0)
      ) {
        throw new Error(`Invalid winning amount for ${playerName}.`);
      }
    }

    if (isTDM) {
      const winners = players.filter((player) => Boolean(player.is_winner));
      if (!winners.length) {
        throw new Error("Please select at least one TDM winner.");
      }

      const zeroPrizeWinner = winners.find(
        (player) => toNumber(player.winner_prize) <= 0
      );
      if (zeroPrizeWinner) {
        throw new Error(
          `Enter winning amount for ${getBgmiName(zeroPrizeWinner)}.`
        );
      }
    }
  };

  const saveResults = async () => {
    if (!isOnline) {
      setError("Offline mode — connect to save results.");
      return;
    }

    try {
      if (!tournamentId) throw new Error("Please select a tournament first.");
      if (editingLocked) {
        throw new Error(
          "Results cannot be edited after payout or tournament completion."
        );
      }

      validatePlayers();
      setActionLoading(true);
      setError("");
      setSuccess("");

      const payload = {
        players: players.map((player) => ({
          join_id: player.join_id,
          kills: isTDM ? 0 : Number(player.kills || 0),
          points: toNumber(player.points),
          rank_position: isTDM
            ? null
            : player.rank_position === "" ||
              player.rank_position === null ||
              player.rank_position === undefined
            ? null
            : Number(player.rank_position),
          is_winner: Boolean(player.is_winner),
          winner_prize: player.is_winner
            ? Number(player.winner_prize || 0)
            : 0,
        })),
      };

      const data = await apiRequest(
        `/api/admin/tournaments/${encodeURIComponent(tournamentId)}/results`,
        {
          method: "PUT",
          body: JSON.stringify(payload),
        }
      );

      setSuccess(data.message || "Results saved successfully.");
      await reloadCurrentPlayers();
    } catch (err) {
      setError(err.message || "Unable to save results.");
    } finally {
      setActionLoading(false);
    }
  };

  const publishResults = async () => {
    if (!isOnline) {
      setError("Offline mode — connect to publish payouts.");
      return;
    }

    try {
      if (!tournamentId) throw new Error("Please select a tournament first.");
      if (!players.length) throw new Error("No registered players found.");
      if (editingLocked) {
        throw new Error(
          "Results have already been paid or tournament is locked."
        );
      }

      const notSaved = players.filter((player) => {
        const status = normalizeStatus(player.status);
        return status === "" || status === "not_saved";
      });

      if (notSaved.length > 0) {
        throw new Error("Save all player results before publishing.");
      }

      if (isTDM) {
        const winners = players.filter((player) => Boolean(player.is_winner));
        if (!winners.length) {
          throw new Error("Please select the TDM winner before publishing.");
        }

        const invalidWinner = winners.find(
          (player) => toNumber(player.winner_prize) <= 0
        );
        if (invalidWinner) {
          throw new Error(
            `Winning amount is missing for ${getBgmiName(invalidWinner)}.`
          );
        }
      }

      setActionLoading(true);
      setError("");
      setSuccess("");

      const data = await apiRequest(
        `/api/admin/tournaments/${encodeURIComponent(
          tournamentId
        )}/publish-results`,
        {
          method: "POST",
          body: JSON.stringify({}),
        }
      );

      const paidCount = data.paidCount ?? data.paid_count ?? 0;
      const totalAmount = toNumber(data.totalAmount ?? data.total_amount);

      setSuccess(
        `${
          data.message || "Results published successfully."
        } Paid players: ${paidCount}, Total credited: ${formatINR(totalAmount)}`
      );

      await reloadCurrentPlayers();
    } catch (err) {
      setError(err.message || "Unable to publish results.");
    } finally {
      setActionLoading(false);
    }
  };

  const completeTournament = async () => {
    if (!isOnline) {
      setError("Offline mode — connect to complete the tournament.");
      return;
    }

    try {
      if (!tournamentId) throw new Error("Please select a tournament first.");
      if (!players.length) throw new Error("No registered players found.");
      if (isCompleted) throw new Error("This tournament is already completed.");
      if (isCancelled) {
        throw new Error("Cancelled tournaments cannot be completed.");
      }

      const unpaidPlayers = players.filter(
        (player) => normalizeStatus(player.status) !== "paid"
      );

      if (unpaidPlayers.length > 0) {
        throw new Error(
          "All player payouts must be completed before completing the tournament."
        );
      }

      setActionLoading(true);
      setError("");
      setSuccess("");

      const data = await apiRequest(
        `/api/admin/tournaments/${encodeURIComponent(tournamentId)}/complete`,
        {
          method: "POST",
          body: JSON.stringify({}),
        }
      );

      if (data.tournament) {
        setSelectedTournament((previous) => ({
          ...previous,
          ...data.tournament,
        }));
      }

      setSuccess(data.message || "Tournament completed successfully.");
      await fetchTournaments();
    } catch (err) {
      setError(err.message || "Unable to complete tournament.");
    } finally {
      setActionLoading(false);
    }
  };

  const openConfirmModal = (type) => {
    if (actionLoading || !isOnline) return;

    if (type === "publish") {
      setConfirmModal({
        type: "publish",
        title: "Publish Tournament Results?",
        message: `Publish results for "${tournamentName}"? Winnings (${formatINR(
          totalDraftWinning
        )}) will be credited to player wallets. This action cannot be reversed.`,
        confirmText: "Publish Results",
        variant: "primary",
      });
    }

    if (type === "complete") {
      setConfirmModal({
        type: "complete",
        title: "Complete Tournament?",
        message: `Confirm all payouts for "${tournamentName}" are verified. Completing locks this tournament permanently.`,
        confirmText: "Complete Tournament",
        variant: "danger",
      });
    }
  };

  const handleConfirmAction = async () => {
    if (!confirmModal || actionLoading) return;
    const type = confirmModal.type;
    setConfirmModal(null);
    if (type === "publish") await publishResults();
    if (type === "complete") await completeTournament();
  };

  const refreshPage = async () => {
    setError("");
    setSuccess("");
    const currentId = tournamentId;
    const list = await fetchTournaments();
    if (!currentId) return;

    const exists = list.some(
      (item) => String(getTournamentId(item)) === String(currentId)
    );

    if (exists) {
      try {
        const data = await loadPlayersAgain(currentId);
        setPlayers(Array.isArray(data.players) ? data.players : []);
        if (data.tournament) {
          setSelectedTournament((previous) =>
            String(getTournamentId(previous)) !== String(currentId)
              ? previous
              : { ...previous, ...data.tournament }
          );
        }
      } catch (err) {
        setError(err.message || "Unable to refresh player results.");
      }
    }
  };

  return (
    <div className="page ca-tr-page">
      <div className="page-header">
        <div>
          <h2 className="page-title">Tournament Results &amp; Payouts</h2>
          <p className="page-subtitle">
            Record match kills, ranks, and winners, then publish verified wallet payouts for today's Live and Completed matches.
          </p>
        </div>

        <button
          type="button"
          className="btn-refresh"
          onClick={refreshPage}
          disabled={loading || actionLoading || !isOnline}
        >
          <IconRefresh size={15} />
          <span>{loading ? "Loading..." : "Refresh"}</span>
        </button>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          <IconAlert size={16} />
          <div style={{ flex: 1 }}>{error}</div>
          <button
            type="button"
            className="ca-icon-btn"
            onClick={() => setError("")}
            aria-label="Dismiss error"
          >
            <IconClose size={14} />
          </button>
        </div>
      )}

      {success && (
        <div className="alert alert-success" role="status">
          <div style={{ flex: 1 }}>{success}</div>
          <button
            type="button"
            className="ca-icon-btn"
            onClick={() => setSuccess("")}
            aria-label="Dismiss message"
          >
            <IconClose size={14} />
          </button>
        </div>
      )}

      <section className="ca-panel">
        <div className="ca-panel-title">
          <span>Today's Eligible Matches (IST)</span>
          <span className="ca-badge ca-badge--neutral tabular-nums">
            {tournaments.length} Matches
          </span>
        </div>

        {loading ? (
          <div className="ca-skeleton ca-skeleton-row" />
        ) : tournaments.length === 0 ? (
          <div className="ca-empty-state">
            <h4>No Live Matches Today</h4>
            <p>
              Only today's Live or Completed matches appear here. Set a match to
              Live in Tournament Management first.
            </p>
          </div>
        ) : (
          <div className="ca-tr-cards-grid">
            {tournaments.map((tournament) => {
              const id = getTournamentId(tournament);
              const selected = String(tournamentId) === String(id);
              const joinedCount =
                tournament.joinedPlayers ?? tournament.registered ?? 0;
              const tdm = getMatchType(tournament) === "TDM";

              return (
                <button
                  key={id}
                  type="button"
                  className={`ca-tr-match-card ${selected ? "selected" : ""}`}
                  onClick={() => {
                    if (!actionLoading) setSelectedTournament(tournament);
                  }}
                >
                  <div className="ca-tr-match-top">
                    <span className="ca-badge ca-badge--neutral">
                      {tdm ? "TDM" : "CLASSIC"}
                    </span>
                    <span
                      className={`ca-badge ${
                        normalizeStatus(getTournamentStatus(tournament)) ===
                        "live"
                          ? "ca-badge--danger"
                          : "ca-badge--success"
                      }`}
                    >
                      {formatStatus(getTournamentStatus(tournament))}
                    </span>
                  </div>

                  <strong>{getTournamentName(tournament)}</strong>
                  <span className="mono ca-tr-match-id">ID: {id}</span>

                  <div className="ca-tr-match-meta tabular-nums">
                    <span>
                      {tournament.game_mode || tournament.mode || "N/A"} ·{" "}
                      {tournament.map || "N/A"}
                    </span>
                    <span>
                      {joinedCount} Players ·{" "}
                      {formatINR(
                        tournament.prize_pool ?? tournament.prizePool ?? 0
                      )}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {selectedTournament && (
        <>
          <div className="stat-grid">
            <CardStat
              label="Registered Players"
              value={totalPlayers}
              subtitle={`${tournamentName} (${matchType})`}
              accent="crimson"
              icon={IconUsers}
            />
            <CardStat
              label="Results Saved"
              value={`${savedPlayers}/${totalPlayers}`}
              subtitle={`Per Kill: ${formatINR(perKill)}`}
              accent="amber"
              icon={IconMedal}
            />
            <CardStat
              label="Winning Credited"
              value={formatINR(creditedAmount)}
              subtitle={`Draft Total: ${formatINR(totalDraftWinning)}`}
              accent="green"
              icon={IconTrophy}
            />
            <CardStat
              label="Match Status"
              value={formatStatus(tournamentStatus)}
              subtitle={`${paidPlayers}/${totalPlayers} players paid`}
              accent="crimson"
              icon={IconTrophy}
            />
          </div>

          <div className="ca-panel ca-tr-action-bar">
            <div className="ca-search-box">
              <span className="ca-search-icon">
                <IconSearch size={16} />
              </span>
              <input
                type="search"
                className="ca-search-input"
                placeholder="Filter players by BGMI name, BGMI ID, or profile ID..."
                value={playerSearch}
                onChange={(e) => setPlayerSearch(e.target.value)}
                aria-label="Filter registered players"
              />
              {playerSearch && (
                <button
                  type="button"
                  className="ca-search-clear"
                  onClick={() => setPlayerSearch("")}
                  aria-label="Clear search"
                >
                  <IconClose size={14} />
                </button>
              )}
            </div>

            <div className="ca-tr-action-buttons">
              <button
                type="button"
                className="btn-secondary"
                onClick={saveResults}
                disabled={
                  actionLoading ||
                  playersLoading ||
                  !players.length ||
                  editingLocked ||
                  !isOnline
                }
              >
                {actionLoading ? "Working..." : "Save Results"}
              </button>

              <button
                type="button"
                className="btn-primary"
                onClick={() => openConfirmModal("publish")}
                disabled={
                  actionLoading ||
                  playersLoading ||
                  !players.length ||
                  editingLocked ||
                  savedPlayers !== totalPlayers ||
                  !isOnline
                }
              >
                Publish &amp; Credit Winnings
              </button>

              <button
                type="button"
                className="btn-success"
                onClick={() => openConfirmModal("complete")}
                disabled={
                  actionLoading ||
                  playersLoading ||
                  !players.length ||
                  isCompleted ||
                  isCancelled ||
                  paidPlayers !== totalPlayers ||
                  !isOnline
                }
              >
                Complete Tournament
              </button>
            </div>
          </div>

          {playersLoading ? (
            <div className="ca-panel">
              <div className="ca-skeleton ca-skeleton-row" />
              <div className="ca-skeleton ca-skeleton-row" />
              <div className="ca-skeleton ca-skeleton-row" />
            </div>
          ) : (
            <div className="table-container">
              <table className="data-table ca-tr-table">
                <thead>
                  <tr>
                    <th>Player / BGMI Name</th>
                    <th>BGMI ID</th>
                    <th>Profile ID</th>
                    {!isTDM && (
                      <>
                        <th>Kills</th>
                        <th>Rank</th>
                      </>
                    )}
                    <th>Winner</th>
                    <th>Winner Prize</th>
                    {!isTDM && <th>Kill Payout</th>}
                    <th>Total Winning</th>
                    <th>Payment</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredPlayers.length === 0 ? (
                    <tr>
                      <td colSpan={isTDM ? 7 : 10}>
                        <div className="ca-empty-state">
                          <h4>No Players Found</h4>
                          <p>
                            {playerSearch
                              ? "Try clearing your player filter."
                              : "No registered players for this tournament yet."}
                          </p>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredPlayers.map((player) => {
                      const killAmount = isTDM
                        ? 0
                        : toNumber(player.kills) * perKill;
                      const winnerPrize = player.is_winner
                        ? toNumber(player.winner_prize)
                        : 0;
                      const totalWinning = killAmount + winnerPrize;
                      const isPaid = normalizeStatus(player.status) === "paid";
                      const isLocked = editingLocked || isPaid || !isOnline;

                      return (
                        <tr
                          key={player.join_id}
                          className={
                            player.is_winner ? "ca-tr-winner-row" : ""
                          }
                        >
                          <td>
                            <div className="ca-tr-player-cell">
                              <strong>{getBgmiName(player)}</strong>
                              <small>
                                Reg: {player.player_name || "N/A"}
                              </small>
                            </div>
                          </td>

                          <td className="mono">{getBgmiId(player)}</td>
                          <td className="mono">{getProfileId(player)}</td>

                          {!isTDM && (
                            <>
                              <td>
                                <input
                                  className="ca-input ca-tr-num-input tabular-nums"
                                  type="number"
                                  min="0"
                                  step="1"
                                  value={player.kills ?? 0}
                                  disabled={isLocked}
                                  onChange={(event) =>
                                    updatePlayer(
                                      player.join_id,
                                      "kills",
                                      event.target.value
                                    )
                                  }
                                />
                              </td>
                              <td>
                                <input
                                  className="ca-input ca-tr-num-input tabular-nums"
                                  type="number"
                                  min="1"
                                  step="1"
                                  placeholder="-"
                                  value={player.rank_position ?? ""}
                                  disabled={isLocked}
                                  onChange={(event) =>
                                    updatePlayer(
                                      player.join_id,
                                      "rank_position",
                                      event.target.value
                                    )
                                  }
                                />
                              </td>
                            </>
                          )}

                          <td>
                            <label className="ca-tr-winner-toggle">
                              <input
                                type="checkbox"
                                checked={Boolean(player.is_winner)}
                                disabled={isLocked}
                                onChange={(event) =>
                                  toggleWinner(
                                    player.join_id,
                                    event.target.checked
                                  )
                                }
                              />
                              <span>
                                {player.is_winner ? "Winner" : "Select"}
                              </span>
                            </label>
                          </td>

                          <td>
                            <input
                              className="ca-input ca-tr-prize-input tabular-nums"
                              type="number"
                              min="0"
                              step="0.01"
                              value={
                                player.is_winner ? player.winner_prize ?? 0 : 0
                              }
                              disabled={isLocked || !player.is_winner}
                              onChange={(event) =>
                                updatePlayer(
                                  player.join_id,
                                  "winner_prize",
                                  event.target.value
                                )
                              }
                            />
                          </td>

                          {!isTDM && (
                            <td className="tabular-nums">
                              {formatINR(killAmount)}
                            </td>
                          )}

                          <td className="tabular-nums">
                            <strong className="ca-tr-win-total">
                              {formatINR(totalWinning)}
                            </strong>
                          </td>

                          <td>
                            <span
                              className={`ca-badge ${
                                isPaid ? "ca-badge--success" : "ca-badge--warning"
                              }`}
                            >
                              {isPaid ? "Paid" : "Pending"}
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      <ConfirmModal
        open={Boolean(confirmModal)}
        title={confirmModal?.title || "Confirm"}
        message={confirmModal?.message}
        confirmLabel={confirmModal?.confirmText || "Confirm"}
        variant={confirmModal?.variant || "primary"}
        loading={actionLoading}
        onConfirm={handleConfirmAction}
        onCancel={() => !actionLoading && setConfirmModal(null)}
      />
    </div>
  );
};

export default TournamentResults;
