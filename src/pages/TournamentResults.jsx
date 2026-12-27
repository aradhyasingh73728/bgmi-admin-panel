import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import CardStat from "../components/CardStat";
import ConfirmModal from "../components/ConfirmModal";
import PlayerSearchSelect from "../components/PlayerSearchSelect";
import {
  IconAlert,
  IconClose,
  IconMedal,
  IconRefresh,
  IconSearch,
  IconShield,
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
import {
  buildMatchKey,
  calculateSoloPayouts,
  hasPartialPaidSession,
  isEligibleForResults,
  isSoloDynamicMode,
  normalizeDatePart,
  normalizeTimePart,
} from "../utils/soloPrize";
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

const isPaidActiveJoin = (player) => {
  const joinStatus = normalizeStatus(player?.join_status ?? player?.registration_status ?? "");
  const payStatus = normalizeStatus(player?.payment_status ?? "paid");
  const refunded = Boolean(player?.refunded_at);

  if (refunded) return false;
  if (["rejected", "refunded", "cancelled"].includes(joinStatus)) return false;
  if (["refunded", "unpaid", "failed", "pending"].includes(payStatus)) return false;
  return true;
};

const getJoinFeePaid = (player, tournament) => {
  const explicit = player?.entry_fee_paid ?? player?.amount_paid ?? player?.entry_fee;
  if (explicit !== undefined && explicit !== null && explicit !== "") {
    const val = Number(explicit);
    if (Number.isFinite(val) && val >= 0) return val;
  }
  return toNumber(tournament?.entry_fee ?? tournament?.entryFee ?? 0);
};

const EMPTY_RANKS = Object.fromEntries(
  Array.from({ length: 10 }, (_, idx) => [idx + 1, ""])
);

const normalizeMatchKey = (value) => {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const parts = raw.split("|");
  if (parts.length < 3) return raw;
  const tid = parts[0].trim();
  const datePart = normalizeDatePart(parts[1]);
  const timePart = normalizeTimePart(parts[2]);
  return `${tid}|${datePart}|${timePart}`;
};

const filterPlayersForMatchKey = (allPlayers, matchKey) => {
  const targetNorm = normalizeMatchKey(matchKey);
  return (Array.isArray(allPlayers) ? allPlayers : []).filter((p) => {
    if (!p.match_key || !targetNorm) return true;
    return normalizeMatchKey(p.match_key) === targetNorm;
  });
};

const buildMergedSessions = (id, loadedSessions, loadedPlayers, tournament) => {
  const keyMap = new Map();
  const playerList = Array.isArray(loadedPlayers) ? loadedPlayers : [];

  (Array.isArray(loadedSessions) ? loadedSessions : []).forEach((s) => {
    if (s?.match_key) {
      const normKey = normalizeMatchKey(s.match_key);
      keyMap.set(normKey, {
        ...s,
        match_key: normKey || s.match_key,
      });
    }
  });

  playerList.forEach((p) => {
    if (p?.match_key) {
      const normKey = normalizeMatchKey(p.match_key);
      if (!keyMap.has(normKey)) {
        keyMap.set(normKey, {
          match_key: normKey || p.match_key,
          tournament_id: id,
          status: "open",
        });
      }
    }
  });

  const defaultKey = buildMatchKey(id, tournament?.date, tournament?.time);
  const normDefault = normalizeMatchKey(defaultKey);
  if (normalizeDatePart(tournament?.date) && !keyMap.has(normDefault)) {
    keyMap.set(normDefault, {
      match_key: normDefault,
      tournament_id: id,
      match_date: normalizeDatePart(tournament?.date),
      match_time: normalizeTimePart(tournament?.time),
      status: "open",
    });
  }

  const sessions = Array.from(keyMap.values()).map((s) => ({
    ...s,
    playerCount: filterPlayersForMatchKey(playerList, s.match_key).length,
  }));

  return {
    sessions,
    defaultKey: normDefault || defaultKey,
  };
};

const mergeRanksWithServer = (prevDraft, sessionPlayers, { seedUnpaidFromServer = false } = {}) => {
  const activePlayers = (Array.isArray(sessionPlayers) ? sessionPlayers : []).filter(
    isPaidActiveJoin
  );
  const activeJoinIds = new Set(activePlayers.map((p) => String(p.join_id)));

  // Server-paid ranks are authoritative and locked
  const paidByRank = {};
  const paidJoinToRank = new Map();
  (Array.isArray(sessionPlayers) ? sessionPlayers : []).forEach((p) => {
    if (normalizeStatus(p.status) !== "paid") return;
    const r = Number(p.rank_position);
    const jid = String(p.join_id);
    if (Number.isInteger(r) && r >= 1 && r <= 10 && !paidByRank[r]) {
      paidByRank[r] = jid;
      paidJoinToRank.set(jid, r);
    }
  });

  const next = { ...EMPTY_RANKS };
  const usedJoinIds = new Set();

  for (let r = 1; r <= 10; r += 1) {
    if (paidByRank[r]) {
      next[r] = paidByRank[r];
      usedJoinIds.add(paidByRank[r]);
    }
  }

  for (let r = 1; r <= 10; r += 1) {
    if (next[r]) continue;
    const draftJid = String(prevDraft?.[r] || "").trim();
    if (
      draftJid &&
      activeJoinIds.has(draftJid) &&
      !paidJoinToRank.has(draftJid) &&
      !usedJoinIds.has(draftJid)
    ) {
      next[r] = draftJid;
      usedJoinIds.add(draftJid);
    }
  }

  if (seedUnpaidFromServer) {
    (Array.isArray(sessionPlayers) ? sessionPlayers : []).forEach((p) => {
      const r = Number(p.rank_position);
      const jid = String(p.join_id);
      if (
        Number.isInteger(r) &&
        r >= 1 &&
        r <= 10 &&
        !next[r] &&
        activeJoinIds.has(jid) &&
        !usedJoinIds.has(jid) &&
        !paidJoinToRank.has(jid)
      ) {
        next[r] = jid;
        usedJoinIds.add(jid);
      }
    });
  }

  return next;
};


const TournamentResults = () => {
  const navigate = useNavigate();
  const isOnline = useOnlineStatus();

  const [tournaments, setTournaments] = useState([]);
  const [selectedTournament, setSelectedTournament] = useState(null);
  const [players, setPlayers] = useState([]);
  const [playerSearch, setPlayerSearch] = useState("");
  const debouncedSearch = useDebounce(playerSearch, 200);

  // Solo match session state
  const [sessions, setSessions] = useState([]);
  const [selectedMatchKey, setSelectedMatchKey] = useState("");
  const [sessionInfo, setSessionInfo] = useState(null);
  const [soloRanks, setSoloRanks] = useState(EMPTY_RANKS);
  const [payingRank, setPayingRank] = useState(null);
  const soloDraftsBySessionRef = useRef({});
  const selectedMatchKeyRef = useRef("");
  const actionLockRef = useRef(false);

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
      setError("Offline mode — reconnect to load eligible tournaments.");
      return [];
    }

    try {
      setLoading(true);
      setError("");

      const data = await apiRequest("/api/admin/tournaments");
      const allTournaments = Array.isArray(data.tournaments)
        ? data.tournaments
        : [];

      // Probe sessions only for closed Solo tournaments lacking embedded session info
      // so an in-progress partial_paid session stays visible after refresh.
      const closedSoloToProbe = allTournaments
        .filter((item) => {
          const st = normalizeStatus(getTournamentStatus(item));
          return (
            isSoloDynamicMode(item) &&
            ["completed", "paid", "cancelled"].includes(st) &&
            !hasPartialPaidSession(item) &&
            !Array.isArray(item?.sessions) &&
            item?.has_partial_paid_session !== false &&
            !item?.session_status &&
            !item?.payout_status &&
            !item?.match_session_status &&
            Boolean(getTournamentId(item))
          );
        })
        .slice(0, 15);

      const probedById = new Map();
      if (closedSoloToProbe.length > 0) {
        const probeResults = await Promise.allSettled(
          closedSoloToProbe.map(async (item) => {
            const tid = getTournamentId(item);
            const sessionData = await apiRequest(
              `/api/admin/tournaments/${encodeURIComponent(tid)}/sessions`
            );
            const sessionList = Array.isArray(sessionData?.sessions)
              ? sessionData.sessions
              : [];
            return { tid: String(tid), sessionList };
          })
        );

        probeResults.forEach((result) => {
          if (result.status === "fulfilled") {
            const { tid, sessionList } = result.value;
            probedById.set(tid, sessionList);
          }
        });
      }

      const hydratedTournaments = allTournaments.map((item) => {
        const tid = String(getTournamentId(item));
        if (!probedById.has(tid)) return item;
        const sessionList = probedById.get(tid);
        return {
          ...item,
          sessions: sessionList,
          has_partial_paid_session: sessionList.some(
            (s) => normalizeStatus(s?.status) === "partial_paid"
          ),
        };
      });

      const eligibleTournaments = hydratedTournaments.filter((item) =>
        isEligibleForResults(item)
      );

      setTournaments(eligibleTournaments);

      setSelectedTournament((previous) => {
        if (!eligibleTournaments.length) return null;
        if (!previous) return eligibleTournaments[0];

        const previousId = getTournamentId(previous);
        return (
          eligibleTournaments.find(
            (item) => String(getTournamentId(item)) === String(previousId)
          ) || null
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

  const loadSoloSessions = useCallback(
    async (id, fallbackTournament) => {
      if (!id) return [];
      const defaultKey = buildMatchKey(
        id,
        fallbackTournament?.date,
        fallbackTournament?.time
      );

      try {
        const data = await apiRequest(
          `/api/admin/tournaments/${encodeURIComponent(id)}/sessions`
        );
        const list = Array.isArray(data.sessions) ? data.sessions : [];
        if (list.length > 0) return list;
      } catch {
        // Backend sessions endpoint not deployed yet; fall back to tournament default match_key
      }

      if (!normalizeDatePart(fallbackTournament?.date)) return [];
      return [
        {
          match_key: defaultKey,
          tournament_id: id,
          match_date: normalizeDatePart(fallbackTournament?.date),
          match_time: normalizeTimePart(fallbackTournament?.time),
          status:
            normalizeStatus(getTournamentStatus(fallbackTournament)) === "cancelled"
              ? "cancelled_refunded"
              : normalizeStatus(getTournamentStatus(fallbackTournament)) === "completed"
              ? "paid"
              : "open",
        },
      ];
    },
    [apiRequest]
  );

  const selectedTournamentId = getTournamentId(selectedTournament);
  const isSoloSelected = isSoloDynamicMode(selectedTournament);

  useEffect(() => {
    const id = selectedTournamentId;
    if (!id) {
      setPlayers([]);
      setSessions([]);
      setSelectedMatchKey("");
      setSessionInfo(null);
      setSoloRanks(EMPTY_RANKS);
      setPlayersLoading(false);
      return undefined;
    }

    let cancelled = false;

    const loadPlayers = async () => {
      try {
        setPlayersLoading(true);
        setError("");
        setPlayers([]);
        setSoloRanks(EMPTY_RANKS);

        const data = await loadPlayersAgain(id);
        if (cancelled) return;

        const loadedPlayers = Array.isArray(data.players) ? data.players : [];
        const mergedTournament = data.tournament
          ? { ...selectedTournament, ...data.tournament }
          : selectedTournament;

        setPlayers(loadedPlayers);

        if (data.tournament) {
          setSelectedTournament((previous) => {
            if (String(getTournamentId(previous)) !== String(id)) {
              return previous;
            }
            return { ...previous, ...data.tournament };
          });
        }

        if (isSoloDynamicMode(mergedTournament)) {
          const loadedSessions = await loadSoloSessions(id, mergedTournament);
          if (cancelled) return;

          const { sessions: finalSessions, defaultKey } = buildMergedSessions(
            id,
            loadedSessions,
            loadedPlayers,
            mergedTournament
          );

          if (!isEligibleForResults(mergedTournament, finalSessions)) {
            setTournaments((prev) =>
              prev.filter((item) => String(getTournamentId(item)) !== String(id))
            );
            setSelectedTournament((prev) =>
              String(getTournamentId(prev)) === String(id) ? null : prev
            );
            return;
          }

          setSessions(finalSessions);

          const prevKey = normalizeMatchKey(selectedMatchKeyRef.current);
          const sessionWithPlayers = finalSessions.find((s) => s.playerCount > 0);
          const activeKey = finalSessions.some(
            (s) => s.match_key === prevKey
          )
            ? prevKey
            : sessionWithPlayers?.match_key ||
              finalSessions[0]?.match_key ||
              defaultKey;
          selectedMatchKeyRef.current = activeKey;
          setSelectedMatchKey(activeKey);

          const sessionPlayers = filterPlayersForMatchKey(
            loadedPlayers,
            activeKey
          );
          const mergedRanks = mergeRanksWithServer(
            soloDraftsBySessionRef.current[activeKey],
            sessionPlayers,
            { seedUnpaidFromServer: true }
          );
          soloDraftsBySessionRef.current[activeKey] = mergedRanks;
          setSoloRanks(mergedRanks);
        } else {
          if (data.tournament && !isEligibleForResults(mergedTournament)) {
            setTournaments((prev) =>
              prev.filter((item) => String(getTournamentId(item)) !== String(id))
            );
            setSelectedTournament((prev) =>
              String(getTournamentId(prev)) === String(id) ? null : prev
            );
            return;
          }

          setSessions([]);
          selectedMatchKeyRef.current = "";
          setSelectedMatchKey("");
          setSessionInfo(null);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTournamentId, loadPlayersAgain, loadSoloSessions]);

  useEffect(() => {
    selectedMatchKeyRef.current = selectedMatchKey;
    if (!isSoloSelected || !selectedMatchKey) {
      setSessionInfo(null);
      return;
    }
    const found = sessions.find((s) => s.match_key === selectedMatchKey) || null;
    setSessionInfo(found);
  }, [isSoloSelected, selectedMatchKey, sessions]);

  const reloadCurrentPlayers = async () => {
    const id = getTournamentId(selectedTournament);
    if (!id) return;

    const data = await loadPlayersAgain(id);
    if (String(getTournamentId(selectedTournament)) !== String(id)) return;

    const loadedPlayers = Array.isArray(data.players) ? data.players : [];
    setPlayers(loadedPlayers);

    const merged = data.tournament
      ? { ...selectedTournament, ...data.tournament }
      : selectedTournament;

    if (data.tournament) {
      setSelectedTournament((previous) => {
        if (String(getTournamentId(previous)) !== String(id)) {
          return previous;
        }
        return { ...previous, ...data.tournament };
      });
    }

    if (isSoloDynamicMode(merged)) {
      const freshSessions = await loadSoloSessions(id, merged);
      const { sessions: finalSessions, defaultKey } = buildMergedSessions(
        id,
        freshSessions,
        loadedPlayers,
        merged
      );

      if (!isEligibleForResults(merged, finalSessions)) {
        setTournaments((prev) =>
          prev.filter((item) => String(getTournamentId(item)) !== String(id))
        );
        setSelectedTournament((prev) =>
          String(getTournamentId(prev)) === String(id) ? null : prev
        );
        return;
      }

      setSessions(finalSessions);

      const currentKey = normalizeMatchKey(selectedMatchKeyRef.current);
      const sessionWithPlayers = finalSessions.find((s) => s.playerCount > 0);
      const activeKey = finalSessions.some((s) => s.match_key === currentKey)
        ? currentKey
        : sessionWithPlayers?.match_key ||
          finalSessions[0]?.match_key ||
          defaultKey;
      selectedMatchKeyRef.current = activeKey;
      setSelectedMatchKey(activeKey);

      const sessionPlayers = filterPlayersForMatchKey(loadedPlayers, activeKey);
      const currentDraft =
        soloDraftsBySessionRef.current[activeKey] || soloRanks;
      const mergedRanks = mergeRanksWithServer(currentDraft, sessionPlayers, {
        seedUnpaidFromServer: false,
      });
      soloDraftsBySessionRef.current[activeKey] = mergedRanks;
      setSoloRanks(mergedRanks);
    } else if (data.tournament && !isEligibleForResults(merged)) {
      setTournaments((prev) =>
        prev.filter((item) => String(getTournamentId(item)) !== String(id))
      );
      setSelectedTournament((prev) =>
        String(getTournamentId(prev)) === String(id) ? null : prev
      );
    }
  };

  // Legacy mutators (Duo/Squad/TDM only)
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

  // ── SOLO DYNAMIC SESSION CALCULATIONS (NO MIN-10, MANUAL PAY) ──
  const soloSessionPlayers = useMemo(() => {
    if (!isSoloSelected) return [];
    return filterPlayersForMatchKey(players, selectedMatchKey);
  }, [isSoloSelected, players, selectedMatchKey]);

  const soloPaidPlayers = useMemo(
    () => soloSessionPlayers.filter(isPaidActiveJoin),
    [soloSessionPlayers]
  );

  // Map rank -> paid player record (locked once paid on server)
  const soloPaidByRank = useMemo(() => {
    const map = {};
    soloSessionPlayers.forEach((p) => {
      if (normalizeStatus(p.status) !== "paid") return;
      const r = Number(p.rank_position);
      if (Number.isInteger(r) && r >= 1 && r <= 10 && !map[r]) {
        map[r] = p;
      }
    });
    return map;
  }, [soloSessionPlayers]);

  // Map join_id -> paid rank (prevents paying same player twice)
  const soloPaidRankByJoinId = useMemo(() => {
    const map = new Map();
    Object.entries(soloPaidByRank).forEach(([rank, p]) => {
      map.set(String(p.join_id), Number(rank));
    });
    return map;
  }, [soloPaidByRank]);

  const soloPaidRanksCount = Object.keys(soloPaidByRank).length;
  const soloHasAnyPayment =
    soloPaidRanksCount > 0 ||
    Boolean(sessionInfo?.frozen_at) ||
    Number(sessionInfo?.paid_ranks_count || 0) > 0 ||
    ["partial_paid", "paid"].includes(normalizeStatus(sessionInfo?.status));

  const soloLiveCollection = useMemo(
    () =>
      soloPaidPlayers.reduce(
        (sum, p) => sum + getJoinFeePaid(p, selectedTournament),
        0
      ),
    [soloPaidPlayers, selectedTournament]
  );

  // Freeze player count & collection snapshot after the FIRST payment
  const soloEffectivePlayerCount = useMemo(() => {
    if (
      soloHasAnyPayment &&
      Number.isFinite(Number(sessionInfo?.frozen_player_count)) &&
      Number(sessionInfo.frozen_player_count) > 0
    ) {
      return Math.floor(Number(sessionInfo.frozen_player_count));
    }
    return soloPaidPlayers.length;
  }, [soloHasAnyPayment, sessionInfo, soloPaidPlayers.length]);

  const soloEffectiveCollection = useMemo(() => {
    if (
      soloHasAnyPayment &&
      Number.isFinite(Number(sessionInfo?.frozen_collection)) &&
      Number(sessionInfo.frozen_collection) > 0
    ) {
      return Number(sessionInfo.frozen_collection);
    }
    return soloLiveCollection;
  }, [soloHasAnyPayment, sessionInfo, soloLiveCollection]);

  const soloComputed = useMemo(
    () =>
      calculateSoloPayouts(soloEffectiveCollection, soloEffectivePlayerCount),
    [soloEffectiveCollection, soloEffectivePlayerCount]
  );

  const soloEntryFee = toNumber(
    selectedTournament?.entry_fee ?? selectedTournament?.entryFee ?? 0
  );

  const soloSessionStatus = useMemo(() => {
    const infoStatus = normalizeStatus(sessionInfo?.status);
    if (infoStatus === "cancelled_refunded" || isCancelled) {
      return "cancelled_refunded";
    }
    if (
      infoStatus === "paid" ||
      (soloComputed.usedCount > 0 && soloPaidRanksCount >= soloComputed.usedCount)
    ) {
      return "paid";
    }
    if (soloHasAnyPayment) {
      return "partial_paid";
    }
    return "open";
  }, [
    sessionInfo,
    isCancelled,
    soloComputed.usedCount,
    soloPaidRanksCount,
    soloHasAnyPayment,
  ]);

  const soloIsCancelledRefunded = soloSessionStatus === "cancelled_refunded";

  const soloUsedJoinIds = useMemo(() => {
    const used = new Map();
    Object.entries(soloRanks).forEach(([rank, jid]) => {
      if (jid) used.set(String(jid), Number(rank));
    });
    soloPaidRankByJoinId.forEach((rank, jid) => {
      used.set(jid, rank);
    });
    return used;
  }, [soloRanks, soloPaidRankByJoinId]);

  const handleSoloRankChange = (rank, joinId) => {
    if (soloPaidByRank[rank] || soloIsCancelledRefunded) return;
    const key = selectedMatchKeyRef.current || selectedMatchKey;
    setSoloRanks((prev) => {
      const next = { ...prev, [rank]: joinId };
      if (key) {
        soloDraftsBySessionRef.current[key] = next;
      }
      return next;
    });
    setError("");
  };

  const openPaySingleRankConfirm = (rank) => {
    setError("");
    if (!isOnline || actionLoading) return;
    if (soloIsCancelledRefunded) {
      setError("This session was cancelled and refunded. Payouts are disabled.");
      return;
    }
    if (soloPaidByRank[rank]) {
      setError(`Rank #${rank} has already been paid.`);
      return;
    }

    const joinId = String(soloRanks[rank] || "").trim();
    if (!joinId) {
      setError(`Please select a player for Rank #${rank}.`);
      return;
    }

    if (soloPaidRankByJoinId.has(joinId)) {
      setError(
        `This player has already been paid for Rank #${soloPaidRankByJoinId.get(
          joinId
        )}.`
      );
      return;
    }

    const player = soloPaidPlayers.find((p) => String(p.join_id) === joinId);
    if (!player) {
      setError(`Selected player for Rank #${rank} is not a paid participant.`);
      return;
    }

    const prize = soloComputed.prizeByRank(rank);
    const freezeNote = !soloHasAnyPayment
      ? " This first payment will freeze the player count and prize calculation for this session."
      : "";

    setConfirmModal({
      type: "pay_solo_rank",
      rank,
      joinId,
      title: `Pay Rank #${rank} Winner?`,
      message: `Credit ${formatINR(prize)} to ${getBgmiName(
        player
      )} (BGMI ID: ${getBgmiId(player)}) for Rank #${rank}? Server will recalculate and lock this payout.${freezeNote}`,
      confirmText: `Pay ${formatINR(prize)}`,
      variant: "primary",
    });
  };

  const executePaySoloRank = async (rank, joinId) => {
    if (!isOnline || !tournamentId || !selectedMatchKey || actionLockRef.current) {
      return;
    }
    actionLockRef.current = true;
    try {
      setActionLoading(true);
      setPayingRank(rank);
      setError("");
      setSuccess("");

      // Never send prize or commission from frontend — server recalculates & freezes atomically
      const data = await apiRequest(`/api/admin/solo/sessions/pay-rank`, {
        method: "POST",
        body: JSON.stringify({
          tournament_id: tournamentId,
          match_key: selectedMatchKey,
          rank: Number(rank),
          join_id: String(joinId),
        }),
      });

      setSessionInfo((prev) => ({
        ...(prev || {}),
        match_key: data.match_key || selectedMatchKey,
        status: data.status || "partial_paid",
        frozen_at: data.frozen_at || prev?.frozen_at || new Date().toISOString(),
        frozen_player_count:
          data.frozen_player_count ??
          prev?.frozen_player_count ??
          soloEffectivePlayerCount,
        frozen_collection:
          data.frozen_collection ??
          prev?.frozen_collection ??
          soloEffectiveCollection,
        paid_ranks_count: data.paid_ranks_count ?? soloPaidRanksCount + 1,
      }));

      let completionNote = "";
      if (normalizeStatus(data.status) === "paid") {
        try {
          const completeData = await apiRequest(
            `/api/admin/tournaments/${encodeURIComponent(tournamentId)}/complete`,
            {
              method: "POST",
              body: JSON.stringify({}),
            }
          );
          if (completeData?.tournament) {
            setSelectedTournament((previous) =>
              String(getTournamentId(previous)) === String(tournamentId)
                ? { ...previous, ...completeData.tournament }
                : previous
            );
          }
          completionNote = " Tournament marked Completed and moved to History.";
        } catch {
          completionNote =
            " All paying ranks are paid — click Complete Tournament to move it to History.";
        }
      }

      setSuccess(
        `Paid Rank #${rank}: ${formatINR(
          data.prize_paid ?? soloComputed.prizeByRank(rank)
        )} credited to player wallet.${completionNote}`
      );

      await reloadCurrentPlayers();
      await fetchTournaments();
    } catch (err) {
      setError(err.message || `Unable to pay Rank #${rank}.`);
    } finally {
      setPayingRank(null);
      setActionLoading(false);
      actionLockRef.current = false;
    }
  };

  const openPayAllSelectedConfirm = () => {
    setError("");
    if (!isOnline || actionLoading || actionLockRef.current) return;
    if (soloIsCancelledRefunded) {
      setError("This session was cancelled and refunded. Payouts are disabled.");
      return;
    }

    const candidates = [];
    const seenJoins = new Set();

    for (const item of soloComputed.prizes) {
      if (soloPaidByRank[item.rank]) continue;
      const joinId = String(soloRanks[item.rank] || "").trim();
      if (!joinId) continue;

      if (soloPaidRankByJoinId.has(joinId)) {
        setError(
          `The player selected for Rank #${item.rank} has already been paid for Rank #${soloPaidRankByJoinId.get(
            joinId
          )}.`
        );
        return;
      }

      if (seenJoins.has(joinId)) {
        setError(
          `A player is selected for more than one rank. Each player can receive only one prize per session.`
        );
        return;
      }

      const player = soloPaidPlayers.find((p) => String(p.join_id) === joinId);
      if (!player) {
        setError(
          `Selected player for Rank #${item.rank} is not an active paid participant.`
        );
        return;
      }

      seenJoins.add(joinId);
      candidates.push({
        rank: item.rank,
        joinId,
        bgmiName: getBgmiName(player),
        bgmiId: getBgmiId(player),
        prize: item.prize,
      });
    }

    if (candidates.length === 0) {
      setError("Select at least one unpaid player before clicking Pay All Selected.");
      return;
    }

    const total = candidates.reduce((sum, row) => sum + row.prize, 0);
    const freezeNote = !soloHasAnyPayment
      ? " This first payment will freeze the player count and prize calculation for this session."
      : "";

    setConfirmModal({
      type: "pay_all_solo",
      items: candidates,
      total,
      title: `Pay All Selected (${candidates.length} Rank${
        candidates.length === 1 ? "" : "s"
      })?`,
      message: `Atomic payout: if any single rank fails, nobody is paid. Server recalculates every amount and records every wallet credit.${freezeNote}`,
      confirmText: `Pay All (${formatINR(total)})`,
      variant: "primary",
    });
  };

  const executePayAllSelected = async (items) => {
    if (
      !isOnline ||
      !tournamentId ||
      !selectedMatchKey ||
      !Array.isArray(items) ||
      items.length === 0 ||
      actionLockRef.current
    ) {
      return;
    }
    actionLockRef.current = true;
    try {
      setActionLoading(true);
      setPayingRank("all");
      setError("");
      setSuccess("");

      // Never send amounts/commission from frontend — server recalculates atomically
      const data = await apiRequest(`/api/admin/solo/sessions/pay-all`, {
        method: "POST",
        body: JSON.stringify({
          tournament_id: tournamentId,
          match_key: selectedMatchKey,
          assignments: items.map((item) => ({
            rank: Number(item.rank),
            join_id: String(item.joinId),
          })),
        }),
      });

      setSessionInfo((prev) => ({
        ...(prev || {}),
        match_key: data.match_key || selectedMatchKey,
        status: data.status || "partial_paid",
        frozen_at: data.frozen_at || prev?.frozen_at || new Date().toISOString(),
        frozen_player_count:
          data.frozen_player_count ??
          prev?.frozen_player_count ??
          soloEffectivePlayerCount,
        frozen_collection:
          data.frozen_collection ??
          prev?.frozen_collection ??
          soloEffectiveCollection,
        paid_ranks_count:
          data.paid_ranks_count ?? soloPaidRanksCount + items.length,
      }));

      let completionNote = "";
      if (normalizeStatus(data.status) === "paid") {
        try {
          const completeData = await apiRequest(
            `/api/admin/tournaments/${encodeURIComponent(tournamentId)}/complete`,
            {
              method: "POST",
              body: JSON.stringify({}),
            }
          );
          if (completeData?.tournament) {
            setSelectedTournament((previous) =>
              String(getTournamentId(previous)) === String(tournamentId)
                ? { ...previous, ...completeData.tournament }
                : previous
            );
          }
          completionNote = " Tournament marked Completed and moved to History.";
        } catch {
          completionNote =
            " All paying ranks are paid — click Complete Tournament to move it to History.";
        }
      }

      setSuccess(
        `Atomic payout complete: ${
          data.paid_count ?? items.length
        } player(s) paid, total ${formatINR(
          data.total_paid ?? items.reduce((sum, i) => sum + i.prize, 0)
        )} credited.${completionNote}`
      );

      await reloadCurrentPlayers();
      await fetchTournaments();
    } catch (err) {
      setError(
        err.message || "Atomic payout failed — no players were paid."
      );
    } finally {
      setPayingRank(null);
      setActionLoading(false);
      actionLockRef.current = false;
    }
  };

  const openCancelRefundConfirm = () => {
    setError("");
    if (!isOnline || actionLoading || actionLockRef.current) return;
    if (soloHasAnyPayment) {
      setError(
        "Cancel & Refund is disabled because at least one prize has already been paid for this session."
      );
      return;
    }
    if (soloIsCancelledRefunded) {
      setError("This session has already been cancelled and refunded.");
      return;
    }
    if (soloPaidPlayers.length === 0) {
      setError("No active paid players to refund in this session.");
      return;
    }

    setConfirmModal({
      type: "cancel_refund_solo",
      title: "Cancel Session & Refund All Players?",
      message: `Cancel "${tournamentName}" (${selectedMatchKey}) and refund ${formatINR(
        soloLiveCollection
      )} across ${soloPaidPlayers.length} paid player${
        soloPaidPlayers.length === 1 ? "" : "s"
      }? Each player can only be refunded once.`,
      confirmText: "Cancel & Refund",
      variant: "danger",
    });
  };

  const executeCancelRefundSolo = async () => {
    if (!isOnline || !tournamentId || !selectedMatchKey || actionLockRef.current) {
      return;
    }
    actionLockRef.current = true;
    try {
      setActionLoading(true);
      setError("");
      setSuccess("");

      const data = await apiRequest(`/api/admin/solo/sessions/cancel-refund`, {
        method: "POST",
        body: JSON.stringify({
          tournament_id: tournamentId,
          match_key: selectedMatchKey,
        }),
      });

      setSessionInfo((prev) => ({
        ...(prev || {}),
        match_key: data.match_key || selectedMatchKey,
        status: "cancelled_refunded",
        total_refunded: data.total_refunded ?? soloLiveCollection,
      }));

      setSuccess(
        `Session cancelled & refunded: ${
          data.refunded_players ?? soloPaidPlayers.length
        } player(s) refunded, total ${formatINR(
          data.total_refunded ?? soloLiveCollection
        )}.`
      );

      await reloadCurrentPlayers();
      await fetchTournaments();
    } catch (err) {
      setError(err.message || "Unable to cancel and refund session.");
    } finally {
      setActionLoading(false);
      actionLockRef.current = false;
    }
  };

  // ── LEGACY DUO/SQUAD/TDM CALCULATIONS (UNCHANGED) ──────────────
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
    const source = isSoloSelected ? soloSessionPlayers : players;
    if (!q) return source;
    return source.filter(
      (p) =>
        getBgmiName(p).toLowerCase().includes(q) ||
        String(getBgmiId(p)).toLowerCase().includes(q) ||
        String(getProfileId(p)).toLowerCase().includes(q) ||
        String(p.player_name || "").toLowerCase().includes(q)
    );
  }, [isSoloSelected, soloSessionPlayers, players, debouncedSearch]);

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

      if (isSoloSelected) {
        if (soloSessionStatus !== "paid") {
          throw new Error(
            "Complete all paying Solo rank payouts before completing the tournament."
          );
        }
      } else {
        const unpaidPlayers = players.filter(
          (player) => normalizeStatus(player.status) !== "paid"
        );

        if (unpaidPlayers.length > 0) {
          throw new Error(
            "All player payouts must be completed before completing the tournament."
          );
        }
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
    if (!confirmModal || actionLoading || actionLockRef.current) return;
    const modal = confirmModal;
    setConfirmModal(null);
    if (modal.type === "publish") await publishResults();
    if (modal.type === "complete") await completeTournament();
    if (modal.type === "pay_solo_rank") {
      await executePaySoloRank(modal.rank, modal.joinId);
    }
    if (modal.type === "pay_all_solo") {
      await executePayAllSelected(modal.items);
    }
    if (modal.type === "cancel_refund_solo") {
      await executeCancelRefundSolo();
    }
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
        await reloadCurrentPlayers();
      } catch (err) {
        setError(err.message || "Unable to refresh player results.");
      }
    }
  };

  const soloRankRows = useMemo(() => {
    if (!isSoloSelected) return [];
    return soloComputed.prizes.map((item) => {
      const paidPlayer = soloPaidByRank[item.rank] || null;
      const selectedJoinId = paidPlayer
        ? String(paidPlayer.join_id)
        : String(soloRanks[item.rank] || "");
      const player =
        paidPlayer ||
        soloPaidPlayers.find((p) => String(p.join_id) === selectedJoinId) ||
        null;

      return {
        rank: item.rank,
        weight: item.weight,
        prize: paidPlayer
          ? toNumber(paidPlayer.total_winning ?? item.prize)
          : item.prize,
        selectedJoinId,
        player,
        isPaid: Boolean(paidPlayer),
      };
    });
  }, [isSoloSelected, soloComputed, soloPaidByRank, soloRanks, soloPaidPlayers]);

  const soloSelectedUnpaidCount = soloRankRows.filter(
    (row) => !row.isPaid && Boolean(row.selectedJoinId)
  ).length;
  const soloSelectedUnpaidTotal = soloRankRows.reduce(
    (sum, row) => (!row.isPaid && row.selectedJoinId ? sum + row.prize : sum),
    0
  );

  return (
    <div className="page ca-tr-page">
      <div className="page-header">
        <div>
          <h2 className="page-title">Tournament Results &amp; Payouts</h2>
          <p className="page-subtitle">
            Solo mode pays Top 10 ranks dynamically (with #4–10 equal split) from actual joined players with manual per-rank approval. Duo, Squad, and TDM retain their existing payout flow.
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
          <span>Eligible Tournaments</span>
          <span className="ca-badge ca-badge--neutral tabular-nums">
            {tournaments.length} Matches
          </span>
        </div>

        {loading ? (
          <div className="ca-skeleton ca-skeleton-row" />
        ) : tournaments.length === 0 ? (
          <div className="ca-empty-state">
            <h4>No Eligible Matches</h4>
            <p>
              Only Live tournaments appear here. Upcoming, Open, Published,
              Scheduled, Draft, and Hidden matches stay hidden until set to Live.
              Closed matches appear only if a partial_paid session still needs
              remaining rank payouts.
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
              const solo = isSoloDynamicMode(tournament);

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
                      {solo ? "SOLO · TOP 10" : tdm ? "TDM" : "LEGACY CLASSIC"}
                    </span>
                    <span
                      className={`ca-badge ${
                        normalizeStatus(getTournamentStatus(tournament)) ===
                        "live"
                          ? "ca-badge--danger"
                          : normalizeStatus(getTournamentStatus(tournament)) ===
                            "cancelled"
                          ? "ca-badge--warning"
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
                      {normalizeDatePart(tournament.date) || "No Date"}{" "}
                      {tournament.time ? `• ${normalizeTimePart(tournament.time)}` : ""}
                    </span>
                    <span>
                      {joinedCount} Players · Entry{" "}
                      {formatINR(tournament.entry_fee ?? tournament.entryFee ?? 0)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {selectedTournament && isSoloSelected && (
        <>
          <section className="ca-panel ca-tr-session-panel">
            <div className="ca-tr-session-bar">
              <div className="ca-tr-session-select-wrap">
                <label htmlFor="solo-match-key">
                  Match Session (<code>tournament_id|date|time</code>)
                </label>
                <select
                  id="solo-match-key"
                  className="ca-select mono"
                  value={selectedMatchKey}
                  onChange={(e) => {
                    const nextKey = e.target.value;
                    selectedMatchKeyRef.current = nextKey;
                    setSelectedMatchKey(nextKey);
                    const nextSessionPlayers = filterPlayersForMatchKey(
                      players,
                      nextKey
                    );
                    const restored = mergeRanksWithServer(
                      soloDraftsBySessionRef.current[nextKey],
                      nextSessionPlayers,
                      { seedUnpaidFromServer: true }
                    );
                    soloDraftsBySessionRef.current[nextKey] = restored;
                    setSoloRanks(restored);
                  }}
                  disabled={playersLoading || actionLoading}
                >
                  {sessions.map((s) => (
                    <option key={s.match_key} value={s.match_key}>
                      {s.match_key} ({formatStatus(s.status || "open")} ·{" "}
                      {s.playerCount ?? 0} player
                      {(s.playerCount ?? 0) === 1 ? "" : "s"})
                    </option>
                  ))}
                </select>
              </div>

              <div className="ca-tr-session-actions">
                <span
                  className={`ca-badge ${
                    soloSessionStatus === "paid"
                      ? "ca-badge--success"
                      : soloSessionStatus === "cancelled_refunded"
                      ? "ca-badge--danger"
                      : soloHasAnyPayment
                      ? "ca-badge--warning"
                      : "ca-badge--neutral"
                  }`}
                >
                  {formatStatus(soloSessionStatus)}
                </span>

                {soloHasAnyPayment && !soloIsCancelledRefunded && (
                  <span className="ca-badge ca-badge--warning">
                    Calculation Frozen
                  </span>
                )}

                <button
                  type="button"
                  className="btn-secondary"
                  onClick={refreshPage}
                  disabled={loading || playersLoading || actionLoading || !isOnline}
                >
                  <IconRefresh size={14} />
                  <span>Recalculate / Refresh</span>
                </button>

                <button
                  type="button"
                  className="btn-danger"
                  onClick={openCancelRefundConfirm}
                  disabled={
                    actionLoading ||
                    playersLoading ||
                    soloHasAnyPayment ||
                    soloIsCancelledRefunded ||
                    soloPaidPlayers.length === 0 ||
                    !isOnline
                  }
                >
                  Cancel &amp; Refund
                </button>

                {soloSessionStatus === "paid" &&
                  !isCompleted &&
                  !isCancelled && (
                    <button
                      type="button"
                      className="btn-success"
                      onClick={() => openConfirmModal("complete")}
                      disabled={actionLoading || playersLoading || !isOnline}
                    >
                      Complete Tournament
                    </button>
                  )}
              </div>
            </div>

            {soloIsCancelledRefunded && (
              <div className="alert alert-warning" role="status" style={{ marginTop: 12 }}>
                <IconAlert size={16} />
                <div>
                  This match session was manually cancelled and refunded. Payouts are permanently disabled and duplicate refunds are blocked.
                </div>
              </div>
            )}

            {!playersLoading &&
              soloSessionPlayers.length === 0 &&
              players.length > 0 && (
                <div className="alert alert-warning" role="status" style={{ marginTop: 12 }}>
                  <IconAlert size={16} />
                  <div>
                    This session shows 0 players, but {players.length} player(s) exist under another match session key in this tournament. Switch the Match Session dropdown above to view them.
                  </div>
                </div>
              )}

            {soloHasAnyPayment && !soloIsCancelledRefunded && (
              <div className="alert alert-info" role="status" style={{ marginTop: 12 }}>
                <IconShield size={16} />
                <div>
                  <strong>Calculation Frozen:</strong> The first payment has been credited, so player count ({soloEffectivePlayerCount}) and collection ({formatINR(soloEffectiveCollection)}) are frozen for this session. Cancel &amp; Refund is disabled.
                </div>
              </div>
            )}
          </section>

          <div className="ca-tr-solo-stats">
            <CardStat
              label="Joined Paid Players"
              value={soloEffectivePlayerCount}
              subtitle={
                soloHasAnyPayment
                  ? `Frozen (${soloPaidPlayers.length} active)`
                  : `Paying top ${soloComputed.usedCount} ranks`
              }
              accent="crimson"
              icon={IconUsers}
            />
            <CardStat
              label="Entry Fee"
              value={formatINR(soloEntryFee)}
              subtitle="Per joined player"
              accent="neutral"
              icon={IconMedal}
            />
            <CardStat
              label="Total Collection"
              value={formatINR(soloComputed.collection)}
              subtitle="Sum of entry fees paid"
              accent="crimson"
              icon={IconMedal}
            />
            <CardStat
              label="Total Payout Pool"
              value={formatINR(soloComputed.sumPrizes)}
              subtitle="Sum of rank prizes"
              accent="green"
              icon={IconTrophy}
            />
            <CardStat
              label="Commission"
              value={formatINR(soloComputed.commission)}
              subtitle="Collection − sum(prizes)"
              accent="amber"
              icon={IconShield}
            />
          </div>

          <section className="ca-panel">
            <div className="ca-panel-title">
              <span>Manual Rank Payouts (Ranks 1–{soloComputed.usedCount})</span>
              <div className="ca-tr-panel-title-actions">
                <span className="ca-badge ca-badge--neutral">
                  Ranks 4–10 equal · Others get ₹0
                </span>
                {soloRankRows.length > 0 && (
                  <button
                    type="button"
                    className="btn-primary ca-tr-pay-btn"
                    onClick={openPayAllSelectedConfirm}
                    disabled={
                      soloIsCancelledRefunded ||
                      soloSelectedUnpaidCount === 0 ||
                      actionLoading ||
                      playersLoading ||
                      !isOnline
                    }
                  >
                    {payingRank === "all"
                      ? "Paying All..."
                      : soloSelectedUnpaidCount > 0
                      ? `Pay All Selected (${soloSelectedUnpaidCount} · ${formatINR(
                          soloSelectedUnpaidTotal
                        )})`
                      : "Pay All Selected"}
                  </button>
                )}
              </div>
            </div>

            {playersLoading ? (
              <div className="ca-skeleton ca-skeleton-row" />
            ) : soloRankRows.length === 0 ? (
              <div className="ca-empty-state">
                <h4>No Paid Players Joined</h4>
                <p>
                  Payout rows are generated dynamically from the actual joined paid players. Click Refresh after players join.
                </p>
              </div>
            ) : (
              <>
                <div className="table-container">
                  <table className="data-table ca-tr-solo-rank-table">
                    <thead>
                      <tr>
                        <th>Rank</th>
                        <th>Prize</th>
                        <th>Player</th>
                        <th>Pay</th>
                        <th>Paid Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {soloRankRows.map(
                        ({ rank, prize, selectedJoinId, player, isPaid }) => {
                          const isPayingThis = payingRank === rank;
                          return (
                            <tr
                              key={rank}
                              className={isPaid ? "ca-tr-paid-row" : ""}
                            >
                              <td className="mono">
                                <strong>#{rank}</strong>
                              </td>

                              <td className="tabular-nums">
                                <strong className="ca-tr-win-total">
                                  {formatINR(prize)}
                                </strong>
                              </td>

                              <td>
                                {isPaid ? (
                                  <div className="ca-tr-player-cell">
                                    <strong>{getBgmiName(player)}</strong>
                                    <small className="mono">
                                      BGMI ID: {getBgmiId(player)}
                                    </small>
                                  </div>
                                ) : (
                                  <PlayerSearchSelect
                                    value={selectedJoinId}
                                    disabled={
                                      soloIsCancelledRefunded ||
                                      actionLoading ||
                                      !isOnline
                                    }
                                    ariaLabel={`Select player for Rank ${rank}`}
                                    placeholder="Search BGMI name or ID..."
                                    emptyText="No player found"
                                    onChange={(nextValue) =>
                                      handleSoloRankChange(rank, nextValue)
                                    }
                                    options={soloPaidPlayers.map((p) => {
                                      const jid = String(p.join_id);
                                      const takenByRank =
                                        soloUsedJoinIds.get(jid);
                                      const paidForRank =
                                        soloPaidRankByJoinId.get(jid);
                                      const disabledDup =
                                        (takenByRank !== undefined &&
                                          takenByRank !== rank) ||
                                        (paidForRank !== undefined &&
                                          paidForRank !== rank);

                                      return {
                                        value: jid,
                                        bgmiName: getBgmiName(p),
                                        bgmiId: String(getBgmiId(p)),
                                        playerName: String(p.player_name || ""),
                                        profileId: String(getProfileId(p)),
                                        disabled: disabledDup,
                                        disabledReason: paidForRank
                                          ? `Paid Rank #${paidForRank}`
                                          : disabledDup
                                          ? `Selected Rank #${takenByRank}`
                                          : "",
                                      };
                                    })}
                                  />
                                )}
                              </td>

                              <td>
                                <button
                                  type="button"
                                  className="btn-primary ca-tr-pay-btn"
                                  onClick={() => openPaySingleRankConfirm(rank)}
                                  disabled={
                                    isPaid ||
                                    soloIsCancelledRefunded ||
                                    !selectedJoinId ||
                                    actionLoading ||
                                    !isOnline
                                  }
                                >
                                  {isPaid
                                    ? "Paid"
                                    : isPayingThis
                                    ? "Paying..."
                                    : `Pay ${formatINR(prize)}`}
                                </button>
                              </td>

                              <td>
                                <span
                                  className={`ca-badge ${
                                    isPaid
                                      ? "ca-badge--success"
                                      : soloIsCancelledRefunded
                                      ? "ca-badge--danger"
                                      : "ca-badge--warning"
                                  }`}
                                >
                                  {isPaid
                                    ? "Paid"
                                    : soloIsCancelledRefunded
                                    ? "Refunded"
                                    : "Pending"}
                                </span>
                              </td>
                            </tr>
                          );
                        }
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="ca-tr-solo-footer">
                  <div className="ca-tr-solo-note">
                    Formula: points(rank) = floor(totalPoints × share / 600), shares [200,100,50,7,7,7,7,7,7,7], using first min(10, players). Ranks 11+ receive 0 points. Server remains authoritative and freezes the calculation on the first payout.
                  </div>
                  <button
                    type="button"
                    className="btn-primary ca-tr-pay-btn"
                    onClick={openPayAllSelectedConfirm}
                    disabled={
                      soloIsCancelledRefunded ||
                      soloSelectedUnpaidCount === 0 ||
                      actionLoading ||
                      playersLoading ||
                      !isOnline
                    }
                  >
                    {payingRank === "all"
                      ? "Paying All..."
                      : soloSelectedUnpaidCount > 0
                      ? `Pay All Selected (${formatINR(soloSelectedUnpaidTotal)})`
                      : "Pay All Selected"}
                  </button>
                </div>
              </>
            )}
          </section>

          <section className="ca-panel">
            <div className="ca-panel-title">
              <span>Joined Players in Session</span>
              <div className="ca-search-box" style={{ maxWidth: 320 }}>
                <span className="ca-search-icon">
                  <IconSearch size={15} />
                </span>
                <input
                  type="search"
                  className="ca-search-input"
                  placeholder="Filter players..."
                  value={playerSearch}
                  onChange={(e) => setPlayerSearch(e.target.value)}
                  aria-label="Filter joined players"
                />
                {playerSearch && (
                  <button
                    type="button"
                    className="ca-search-clear"
                    onClick={() => setPlayerSearch("")}
                    aria-label="Clear filter"
                  >
                    <IconClose size={14} />
                  </button>
                )}
              </div>
            </div>

            <div className="table-container">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>BGMI Name</th>
                    <th>BGMI ID</th>
                    <th>Profile ID</th>
                    <th>Entry Paid</th>
                    <th>Payment</th>
                    <th>Assigned Rank</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredPlayers.length === 0 ? (
                    <tr>
                      <td colSpan="6">
                        <div className="ca-empty-state">
                          <h4>No Players Found</h4>
                          <p>No joined players match this session or search filter.</p>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredPlayers.map((p) => {
                      const activePaid = isPaidActiveJoin(p);
                      const assignedRank = soloUsedJoinIds.get(String(p.join_id));
                      return (
                        <tr key={p.join_id}>
                          <td>
                            <div className="ca-tr-player-cell">
                              <strong>{getBgmiName(p)}</strong>
                              <small>Reg: {p.player_name || "N/A"}</small>
                            </div>
                          </td>
                          <td className="mono">{getBgmiId(p)}</td>
                          <td className="mono">{getProfileId(p)}</td>
                          <td className="tabular-nums">
                            {formatINR(getJoinFeePaid(p, selectedTournament))}
                          </td>
                          <td>
                            <span
                              className={`ca-badge ${
                                p.refunded_at
                                  ? "ca-badge--warning"
                                  : activePaid
                                  ? "ca-badge--success"
                                  : "ca-badge--danger"
                              }`}
                            >
                              {p.refunded_at
                                ? "Refunded"
                                : activePaid
                                ? "Paid"
                                : "Inactive"}
                            </span>
                          </td>
                          <td className="mono">
                            {assignedRank
                              ? `#${assignedRank} (${formatINR(
                                  normalizeStatus(p.status) === "paid" &&
                                    p.total_winning !== undefined &&
                                    p.total_winning !== null
                                    ? toNumber(p.total_winning)
                                    : soloComputed.prizeByRank(assignedRank)
                                )})`
                              : "Not assigned"}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {selectedTournament && !isSoloSelected && (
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
      >
        {confirmModal?.type === "pay_all_solo" &&
          Array.isArray(confirmModal.items) && (
            <div className="ca-tr-confirm-summary">
              <table className="ca-tr-confirm-table">
                <thead>
                  <tr>
                    <th>Rank</th>
                    <th>Player</th>
                    <th>BGMI ID</th>
                    <th className="ca-tr-confirm-num">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {confirmModal.items.map((item) => (
                    <tr key={item.rank}>
                      <td className="mono">#{item.rank}</td>
                      <td>{item.bgmiName}</td>
                      <td className="mono">{item.bgmiId}</td>
                      <td className="ca-tr-confirm-num tabular-nums">
                        {formatINR(item.prize)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan="3">
                      <strong>Total Payout</strong>
                    </td>
                    <td className="ca-tr-confirm-num tabular-nums">
                      <strong>{formatINR(confirmModal.total)}</strong>
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
      </ConfirmModal>
    </div>
  );
};

export default TournamentResults;
