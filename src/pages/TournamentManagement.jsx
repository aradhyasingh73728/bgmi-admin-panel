import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link, useNavigate } from "react-router-dom";
import CardStat from "../components/CardStat";
import ConfirmModal from "../components/ConfirmModal";
import {
  IconAlert,
  IconClock,
  IconClose,
  IconKey,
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
  onAdminLogout,
} from "../utils/auth";
import { useOnlineStatus } from "../utils/pwa";
import { formatINR, isSafeHttpUrl, useDebounce } from "../utils/security";
import {
  SOLO_COMMISSION_PERCENT,
  calculateSoloPayouts,
  isSettledTournament,
  isSoloDynamicMode,
} from "../utils/soloPrize";
import "./TournamentManagement.css";

const API_BASE = getTournamentApiBase();

const STATUSES = ["Draft", "Upcoming", "Live", "Cancelled"];

const TDM_MODES = [
  { value: "1v1", slots: 2 },
  { value: "2v2", slots: 4 },
  { value: "3v3", slots: 6 },
  { value: "4v4", slots: 8 },
  { value: "5v5", slots: 10 },
];

const TDM_MAPS = [
  "Warehouse",
  "Hangar",
  "Ruins",
  "Library",
  "Santorini",
  "Town",
];

const CLASSIC_MAPS = ["Erangel", "Livik", "Miramar", "Sanhok", "Vikendi"];

const PAGE_SIZE = 25;
const SLOW_LOAD_MS = 4000;

let cachedTournaments = null;
let cachedDailyRules = null;

onAdminLogout(() => {
  cachedTournaments = null;
  cachedDailyRules = null;
});

const getTodayDate = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

const makeId = () => {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(5);
  window.crypto.getRandomValues(bytes);
  return `BG${Array.from(bytes, (b) => chars[b % chars.length]).join("")}`;
};

const getTimeInput = (value) => (value ? String(value).slice(0, 5) : "");

const getVisibilityLabel = (tournament) => {
  if (tournament.is_hidden) return "Hidden";
  if (tournament.published) return "Published";
  return "Unpublished";
};

const getTdmSlots = (mode) =>
  TDM_MODES.find((item) => item.value === mode)?.slots || 2;

const isLockedStatus = (status) =>
  status === "Completed" || status === "Cancelled";

const dateTimeKey = (t) =>
  `${String(t.date || "").slice(0, 10)} ${getTimeInput(t.time)}`;

const EMPTY_FORM = {
  name: "",
  mode: "Solo",
  type: "Classic",
  map: "Erangel",
  date: "",
  time: "10:00",
  entryFee: "0",
  prizePool: "0",
  perKill: "0",
  totalSlots: "50",
  image: "",
  description: "",
  status: "Draft",
};

const TournamentManagement = () => {
  const navigate = useNavigate();
  const isOnline = useOnlineStatus();

  const [tournaments, setTournaments] = useState(
    () => cachedTournaments || []
  );
  const [loading, setLoading] = useState(() => cachedTournaments === null);
  const [refreshing, setRefreshing] = useState(false);
  const [slowLoad, setSlowLoad] = useState(false);

  const [saving, setSaving] = useState(false);
  const [actionId, setActionId] = useState("");

  const [dailyRules, setDailyRules] = useState(() => cachedDailyRules || {});
  const [dailyActionId, setDailyActionId] = useState("");

  const [error, setError] = useState("");
  const [toast, setToast] = useState(null);

  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 200);
  const [filterStatus, setFilterStatus] = useState("All");
  const [filterType, setFilterType] = useState("All");

  const [activeSection, setActiveSection] = useState("today");
  const [today, setToday] = useState(getTodayDate());
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState("");
  const [form, setForm] = useState({
    ...EMPTY_FORM,
    date: getTodayDate(),
  });

  const [confirmState, setConfirmState] = useState(null);
  const confirmResolver = useRef(null);
  const loadRequestRef = useRef(0);
  const hasLoadedTournamentsRef = useRef(cachedTournaments !== null);
  const hasLoadedDailyRef = useRef(cachedDailyRules !== null);

  const notify = useCallback((type, text) => {
    setToast({ type, text, id: Date.now() });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  const askConfirm = useCallback(
    (options) =>
      new Promise((resolve) => {
        confirmResolver.current = resolve;
        setConfirmState(options);
      }),
    []
  );

  const closeConfirm = useCallback((result) => {
    if (confirmResolver.current) confirmResolver.current(result);
    confirmResolver.current = null;
    setConfirmState(null);
  }, []);

  useEffect(() => {
    if (hasLoadedTournamentsRef.current) cachedTournaments = tournaments;
  }, [tournaments]);

  useEffect(() => {
    if (hasLoadedDailyRef.current) cachedDailyRules = dailyRules;
  }, [dailyRules]);

  useEffect(() => {
    const interval = setInterval(() => {
      const latestDate = getTodayDate();
      setToday((previous) =>
        previous !== latestDate ? latestDate : previous
      );
    }, 30000);

    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!loading) {
      setSlowLoad(false);
      return undefined;
    }

    const timer = setTimeout(() => setSlowLoad(true), SLOW_LOAD_MS);
    return () => clearTimeout(timer);
  }, [loading]);

  const apiRequest = useCallback(
    async (path, options = {}) => {
      const token = getAdminToken();

      if (!token) {
        logoutAdmin(navigate);
        throw new Error("Admin token not found. Please log in again.");
      }

      const response = await fetch(`${API_BASE}${path}`, {
        ...options,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          ...(options.headers || {}),
        },
        cache: "no-store",
      });

      let result;
      try {
        result = await response.json();
      } catch {
        throw new Error(`Invalid server response (HTTP ${response.status}).`);
      }

      if (response.status === 401) {
        logoutAdmin(navigate);
        throw new Error("Admin session expired. Please log in again.");
      }

      if (response.status === 403) {
        throw new Error("You do not have permission to perform this action.");
      }

      if (!response.ok || !result.success) {
        throw new Error(
          result.error ||
            result.message ||
            `Request failed (HTTP ${response.status}).`
        );
      }

      return result;
    },
    [navigate]
  );

  const loadTournaments = useCallback(
    async (manual = false) => {
      if (navigator.onLine === false) {
        setLoading(false);
        setRefreshing(false);
        setError("Offline mode — connect to load tournaments.");
        return;
      }

      const requestId = ++loadRequestRef.current;
      if (manual) setRefreshing(true);
      setError("");

      const tournamentsTask = apiRequest("/api/admin/tournaments")
        .then(async (result) => {
          if (requestId !== loadRequestRef.current) return;
          const list = Array.isArray(result.tournaments)
            ? result.tournaments
            : [];
          hasLoadedTournamentsRef.current = true;
          setTournaments(list);
          setLoading(false);

          // Probe Solo match sessions for active tournaments with joined players
          // so fully paid matches move to History even if backend kept status="Live".
          const soloToProbe = list
            .filter((item) => {
              const st = item?.status || "Draft";
              return (
                isSoloDynamicMode(item) &&
                !isLockedStatus(st) &&
                Number(item?.joinedPlayers || 0) > 0 &&
                !Array.isArray(item?.sessions) &&
                !item?.session_status &&
                !item?.payout_status &&
                !item?.match_session_status &&
                Boolean(item?.id)
              );
            })
            .slice(0, 15);

          if (soloToProbe.length === 0) return;

          const probeResults = await Promise.allSettled(
            soloToProbe.map(async (item) => {
              const sessionData = await apiRequest(
                `/api/admin/tournaments/${encodeURIComponent(item.id)}/sessions`
              );
              const sessionList = Array.isArray(sessionData?.sessions)
                ? sessionData.sessions
                : [];
              return { id: String(item.id), sessionList };
            })
          );

          if (requestId !== loadRequestRef.current) return;

          const sessionsById = new Map();
          probeResults.forEach((entry) => {
            if (entry.status === "fulfilled" && entry.value.sessionList.length > 0) {
              sessionsById.set(entry.value.id, entry.value.sessionList);
            }
          });

          if (sessionsById.size === 0) return;

          setTournaments((prev) =>
            prev.map((item) => {
              const foundSessions = sessionsById.get(String(item.id));
              if (!foundSessions) return item;
              return {
                ...item,
                sessions: foundSessions,
              };
            })
          );
        })
        .catch((err) => {
          if (requestId !== loadRequestRef.current) return;
          setError(err.message || "Unable to load tournament data.");
        });

      const dailyTask = apiRequest("/api/admin/daily-repeat")
        .then((result) => {
          if (requestId !== loadRequestRef.current) return;
          const rulesMap = {};
          (result.rules || []).forEach((rule) => {
            rulesMap[rule.source_tournament_id] = {
              active: Boolean(rule.active),
              next_run_date: rule.next_run_date || "",
            };
          });
          hasLoadedDailyRef.current = true;
          setDailyRules(rulesMap);
        })
        .catch((err) => {
          if (requestId !== loadRequestRef.current) return;
          setError(
            err.message || "Unable to load daily repeat information."
          );
        });

      await Promise.all([tournamentsTask, dailyTask]);

      if (requestId === loadRequestRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [apiRequest]
  );

  useEffect(() => {
    loadTournaments(false);
  }, [loadTournaments]);

  const classifiedTournaments = useMemo(() => {
    const todayList = [];
    const upcomingList = [];
    const historyList = [];

    tournaments.forEach((tournament) => {
      const date = String(tournament.date || "").slice(0, 10);
      const status = tournament.status || "Draft";

      if (isLockedStatus(status) || isSettledTournament(tournament) || !date) {
        historyList.push(tournament);
        return;
      }

      if (status === "Live") {
        todayList.push(tournament);
        return;
      }

      if (date < today) {
        historyList.push(tournament);
      } else if (date > today) {
        upcomingList.push(tournament);
      } else {
        todayList.push(tournament);
      }
    });

    const ascending = (a, b) => dateTimeKey(a).localeCompare(dateTimeKey(b));
    const descending = (a, b) => dateTimeKey(b).localeCompare(dateTimeKey(a));

    todayList.sort(ascending);
    upcomingList.sort(ascending);
    historyList.sort(descending);

    return {
      today: todayList,
      upcoming: upcomingList,
      history: historyList,
    };
  }, [tournaments, today]);

  const sectionTournaments = useMemo(
    () => classifiedTournaments[activeSection] || [],
    [classifiedTournaments, activeSection]
  );

  const filteredTournaments = useMemo(() => {
    const searchText = debouncedSearch.trim().toLowerCase();

    return sectionTournaments.filter((tournament) => {
      const matchesSearch =
        !searchText ||
        String(tournament.name || "").toLowerCase().includes(searchText) ||
        String(tournament.id || "").toLowerCase().includes(searchText);

      const matchesStatus =
        filterStatus === "All" || tournament.status === filterStatus;

      const matchesType =
        filterType === "All" ||
        (tournament.type || "Classic") === filterType;

      return matchesSearch && matchesStatus && matchesType;
    });
  }, [sectionTournaments, debouncedSearch, filterStatus, filterType]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [activeSection, debouncedSearch, filterStatus, filterType]);

  const visibleTournaments = useMemo(
    () => filteredTournaments.slice(0, visibleCount),
    [filteredTournaments, visibleCount]
  );

  const remainingCount = filteredTournaments.length - visibleTournaments.length;

  const updateField = (event) => {
    const { name, value } = event.target;

    setForm((previous) => {
      const updated = { ...previous, [name]: value };

      if (name === "type") {
        if (value === "TDM") {
          updated.mode = "1v1";
          updated.map = "Warehouse";
          updated.entryFee = "100";
          updated.prizePool = "180";
          updated.perKill = "0";
          updated.totalSlots = "2";
        } else if (value === "Classic") {
          updated.mode = "Solo";
          updated.map = "Erangel";
          updated.perKill = "0";
          updated.prizePool = "0";
          updated.totalSlots = "50";
        } else {
          updated.mode = "Solo";
          updated.map = "Erangel";
          updated.perKill = "0";
          updated.prizePool = "0";
          updated.totalSlots = "50";
        }
      }

      if (name === "mode") {
        if (previous.type === "TDM") {
          updated.totalSlots = String(getTdmSlots(value));
        } else if (value === "Solo") {
          updated.perKill = "0";
          updated.prizePool = "0";
        }
      }

      return updated;
    });
  };

  const resetForm = () => {
    setShowForm(false);
    setEditingId("");
    setForm({ ...EMPTY_FORM, date: getTodayDate() });
  };

  const openCreateForm = () => {
    if (!isOnline) {
      notify("error", "Offline mode — reconnect to create a tournament.");
      return;
    }
    setEditingId("");
    setForm({ ...EMPTY_FORM, date: getTodayDate(), time: "10:00" });
    setError("");
    setShowForm(true);
  };

  const openEditForm = (tournament) => {
    if (!isOnline) {
      notify("error", "Offline mode — reconnect to edit tournaments.");
      return;
    }
    setEditingId(tournament.id);

    setForm({
      name: tournament.name || "",
      mode: tournament.mode || "Solo",
      type: tournament.type || "Classic",
      map: tournament.map || "Erangel",
      date: String(tournament.date || getTodayDate()).slice(0, 10),
      time: getTimeInput(tournament.time) || "10:00",
      entryFee: String(tournament.entryFee ?? 0),
      prizePool: String(tournament.prizePool ?? 0),
      perKill: String(tournament.perKill ?? 0),
      totalSlots: String(tournament.totalSlots ?? 50),
      image: tournament.image || "",
      description: tournament.description || "",
      status: tournament.status || "Draft",
    });

    setError("");
    setShowForm(true);
  };

  const closeForm = useCallback(() => {
    if (saving) return;
    resetForm();
  }, [saving]);

  useEffect(() => {
    if (!showForm) return undefined;

    const onKeyDown = (event) => {
      if (event.key === "Escape" && !confirmState) closeForm();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showForm, confirmState, closeForm]);

  useEffect(() => {
    if (!showForm) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [showForm]);

  const isSoloForm = isSoloDynamicMode({
    mode: form.mode,
    type: form.type,
  });

  const commissionPreview = useMemo(() => {
    if (isSoloForm) {
      const entry = Number(form.entryFee || 0);
      return {
        collection: 0,
        commission: 0,
        pool: 0,
        valid: Number.isFinite(entry) && entry > 0,
      };
    }

    const entry = Number(form.entryFee || 0);
    const prize = Number(form.prizePool || 0);
    const slots = Number(form.totalSlots || 0);
    const collection = entry * slots;
    const commission = collection - prize;

    return { collection, commission, pool: prize, valid: commission >= 0 };
  }, [isSoloForm, form.entryFee, form.prizePool, form.totalSlots]);

  const validateForm = (payload) => {
    const soloMode = isSoloDynamicMode({
      mode: payload.mode,
      type: payload.type,
    });

    if (!payload.name) {
      throw new Error("Tournament name is required.");
    }

    if (soloMode) {
      if (!Number.isFinite(payload.entryFee) || payload.entryFee <= 0) {
        throw new Error("Entry fee must be greater than ₹0 for Solo tournaments.");
      }
      if (!Number.isInteger(payload.totalSlots) || payload.totalSlots < 1) {
        throw new Error("Total slots must be a whole number of at least 1.");
      }
    } else {
      if (!Number.isFinite(payload.entryFee) || payload.entryFee < 0) {
        throw new Error("Entry fee must be a valid amount.");
      }
      if (!Number.isFinite(payload.prizePool) || payload.prizePool < 0) {
        throw new Error("Prize pool must be a valid amount.");
      }
      if (!Number.isFinite(payload.perKill) || payload.perKill < 0) {
        throw new Error("Per-kill amount must be a valid amount.");
      }
      if (!Number.isInteger(payload.totalSlots) || payload.totalSlots < 1) {
        throw new Error("Total slots must be a whole number of at least 1.");
      }
      if (payload.entryFee * payload.totalSlots < payload.prizePool) {
        throw new Error(
          "The prize pool cannot exceed the total entry collection."
        );
      }
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(payload.date || "")) {
      throw new Error("Please select a valid tournament date.");
    }

    if (!editingId && payload.date < getTodayDate()) {
      throw new Error("A new tournament cannot be scheduled in the past.");
    }

    if (!/^\d{2}:\d{2}$/.test(payload.time || "")) {
      throw new Error("Please select a valid tournament time.");
    }

    if (payload.image && !isSafeHttpUrl(payload.image)) {
      throw new Error("Banner Image URL must start with http:// or https://.");
    }

    if (editingId) {
      const existing = tournaments.find((item) => item.id === editingId);
      const joined = Number(existing?.joinedPlayers || 0);

      if (payload.totalSlots < joined) {
        throw new Error(
          `Total slots cannot be lower than ${joined}, because that many players have already joined.`
        );
      }
    }

    if (payload.type === "TDM") {
      if (!TDM_MODES.some((item) => item.value === payload.mode)) {
        throw new Error("Invalid TDM format selected.");
      }

      if (!TDM_MAPS.includes(payload.map)) {
        throw new Error("Invalid TDM map selected.");
      }

      if (payload.totalSlots !== getTdmSlots(payload.mode)) {
        throw new Error("TDM player slots do not match the selected format.");
      }
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (saving || !isOnline) return;

    setSaving(true);
    setError("");

    try {
      const entryFeeNum = Number(form.entryFee);
      const totalSlotsNum = Number(form.totalSlots);

      const payload = {
        name: form.name.trim(),
        mode: form.mode,
        type: form.type,
        map: form.map,
        date: form.date,
        time: form.time,
        entryFee: entryFeeNum,
        // Keep legacy DB columns intact: Solo stores perKill = 0 and prizePool = 0 (payouts calculated from actual joined players)
        prizePool: isSoloForm ? 0 : Number(form.prizePool),
        perKill: isSoloForm ? 0 : Number(form.perKill),
        totalSlots: totalSlotsNum,
        commissionPercent: isSoloForm ? SOLO_COMMISSION_PERCENT : undefined,
        payoutModel: isSoloForm ? "solo_rank_10" : "legacy",
        image: form.image.trim(),
        description: form.description.trim(),
        status: form.status,
      };

      validateForm(payload);

      if (editingId) {
        const result = await apiRequest(
          `/api/admin/tournaments/${encodeURIComponent(editingId)}`,
          { method: "PUT", body: JSON.stringify(payload) }
        );

        notify("success", result.message || "Tournament updated successfully.");
      } else {
        const id = makeId();

        await apiRequest("/api/admin/tournaments", {
          method: "POST",
          body: JSON.stringify({ id, ...payload, published: false }),
        });

        notify("success", `Tournament created successfully. ID: ${id}`);
      }

      resetForm();
      loadTournaments();
    } catch (err) {
      setError(err.message || "Unable to save the tournament.");
    } finally {
      setSaving(false);
    }
  };

  const changeVisibility = async (tournament) => {
    if (!isOnline) {
      notify("error", "Offline mode — reconnect to change visibility.");
      return;
    }

    const isCurrentlyPublished =
      Boolean(tournament.published) && !tournament.is_hidden;
    const shouldPublish = !isCurrentlyPublished;

    const confirmed = await askConfirm({
      title: shouldPublish ? "Publish this tournament?" : "Hide this tournament?",
      message: shouldPublish
        ? `"${tournament.name}" will become visible to players.`
        : `"${tournament.name}" will no longer be visible to players.`,
      confirmText: shouldPublish ? "Publish" : "Hide",
      variant: shouldPublish ? "primary" : "danger",
    });

    if (!confirmed) return;

    setActionId(tournament.id);
    setError("");

    try {
      const result = await apiRequest(
        `/api/admin/tournaments/${encodeURIComponent(tournament.id)}/visibility`,
        {
          method: "PATCH",
          body: JSON.stringify(
            shouldPublish ? { published: true } : { hidden: true }
          ),
        }
      );

      setTournaments((previous) =>
        previous.map((item) =>
          item.id === tournament.id
            ? shouldPublish
              ? { ...item, published: true, is_hidden: false }
              : { ...item, is_hidden: true }
            : item
        )
      );

      notify(
        "success",
        result.message || `Visibility updated for "${tournament.name}".`
      );
      loadTournaments();
    } catch (err) {
      notify("error", err.message || "Unable to update visibility.");
    } finally {
      setActionId("");
    }
  };

  const changeStatus = async (tournament, status) => {
    if (status === tournament.status || !isOnline) return;

    if (status === "Completed") {
      notify(
        "error",
        "Use the Complete Tournament action to mark a tournament as Completed."
      );
      return;
    }

    if (isLockedStatus(tournament.status)) {
      notify(
        "error",
        "The status of a Cancelled or Completed tournament cannot be changed."
      );
      return;
    }

    const extraWarning =
      status === "Cancelled"
        ? " A cancelled tournament cannot be changed again."
        : "";

    const confirmed = await askConfirm({
      title: "Change tournament status?",
      message: `"${tournament.name}" will be set to ${status}.${extraWarning}`,
      confirmText: `Set ${status}`,
      variant: status === "Cancelled" ? "danger" : "primary",
    });

    if (!confirmed) return;

    setActionId(tournament.id);
    setError("");

    try {
      const result = await apiRequest(
        `/api/admin/tournaments/${encodeURIComponent(tournament.id)}/status`,
        { method: "PATCH", body: JSON.stringify({ status }) }
      );

      setTournaments((previous) =>
        previous.map((item) =>
          item.id === tournament.id ? { ...item, status } : item
        )
      );

      notify("success", result.message || "Tournament status updated.");
      loadTournaments();
    } catch (err) {
      notify("error", err.message || "Unable to update the status.");
      loadTournaments();
    } finally {
      setActionId("");
    }
  };

  const toggleDailyRepeat = async (tournament) => {
    if (!isOnline) {
      notify("error", "Offline mode — reconnect to update daily repeat.");
      return;
    }

    const tournamentId = tournament.id;
    const newStatus = !dailyRules[tournamentId]?.active;

    const confirmed = await askConfirm({
      title: newStatus ? "Enable Daily Repeat?" : "Disable Daily Repeat?",
      message: newStatus
        ? `A new copy of "${tournament.name}" will be created automatically every day starting tomorrow.`
        : `"${tournament.name}" will stop generating new tournaments automatically.`,
      confirmText: newStatus ? "Enable Daily" : "Disable Daily",
      variant: newStatus ? "primary" : "danger",
    });

    if (!confirmed) return;

    setDailyActionId(tournamentId);
    setError("");

    try {
      const result = await apiRequest(
        `/api/admin/tournaments/${encodeURIComponent(tournamentId)}/repeat-daily`,
        { method: "POST", body: JSON.stringify({ enabled: newStatus }) }
      );

      setDailyRules((previous) => ({
        ...previous,
        [tournamentId]: {
          active: newStatus,
          next_run_date: previous[tournamentId]?.next_run_date || "",
        },
      }));

      notify(
        "success",
        result.message ||
          (newStatus ? "Daily repeat enabled." : "Daily repeat disabled.")
      );

      loadTournaments();
    } catch (err) {
      notify("error", err.message || "Unable to update daily repeat.");
    } finally {
      setDailyActionId("");
    }
  };

  const duplicateTournament = async (tournament) => {
    if (!isOnline) {
      notify("error", "Offline mode — reconnect to duplicate tournaments.");
      return;
    }

    const newId = makeId();

    const confirmed = await askConfirm({
      title: "Duplicate this tournament?",
      message: `A draft copy of "${tournament.name}" will be created with ID ${newId}.`,
      confirmText: "Create Copy",
      variant: "primary",
    });

    if (!confirmed) return;

    setActionId(tournament.id);

    try {
      const result = await apiRequest(
        `/api/admin/tournaments/${encodeURIComponent(tournament.id)}/duplicate`,
        { method: "POST", body: JSON.stringify({ newId }) }
      );

      notify(
        "success",
        result.message || `Tournament duplicated. New ID: ${newId}`
      );
      loadTournaments();
    } catch (err) {
      notify("error", err.message || "Unable to duplicate the tournament.");
    } finally {
      setActionId("");
    }
  };

  const isClosedHistoryTournament = (tournament) => {
    const status = String(
      tournament?.tournament_status ?? tournament?.status ?? "Draft"
    )
      .trim()
      .toLowerCase();
    return status === "completed" || status === "cancelled";
  };

  const deleteTournament = async (tournament) => {
    if (!isOnline) {
      notify("error", "Offline mode — reconnect to delete tournaments.");
      return;
    }

    const joined = Number(tournament.joinedPlayers || 0);
    const historyRemove = isClosedHistoryTournament(tournament);

    const confirmed = await askConfirm(
      historyRemove
        ? {
            title: "Remove from History?",
            message: `"${tournament.name}" (${tournament.id}) will be removed from History. No refund will be issued, and no data is deleted.`,
            confirmText: "Remove from History",
            variant: "danger",
          }
        : {
            title: "Delete this tournament?",
            message:
              `"${tournament.name}" (${tournament.id}) will be permanently deleted. ` +
              (joined > 0
                ? `${joined} joined player${joined === 1 ? "" : "s"} will be refunded their entry fee. `
                : "") +
              "This action cannot be undone.",
            confirmText: "Delete Tournament",
            variant: "danger",
          }
    );

    if (!confirmed) return;

    setActionId(tournament.id);

    try {
      const endpoint = historyRemove
        ? `/api/admin/tournaments/${encodeURIComponent(
            tournament.id
          )}?mode=history`
        : `/api/admin/tournaments/${encodeURIComponent(tournament.id)}`;

      const result = await apiRequest(endpoint, { method: "DELETE" });

      const refundedPlayers = Number(result.result?.refunded_players || 0);
      const totalRefunded = Number(result.result?.total_refunded || 0);

      setTournaments((previous) =>
        previous.filter((item) => item.id !== tournament.id)
      );

      notify(
        "success",
        historyRemove
          ? "Tournament removed from History (no refund, no data deleted)."
          : `Tournament deleted. ${refundedPlayers} player${
              refundedPlayers === 1 ? "" : "s"
            } refunded, total ${formatINR(totalRefunded)}.`
      );

      loadTournaments();
    } catch (err) {
      const msg = String(err?.message || "");
      const blockedByPayment = /prize paid|refund done|cannot be deleted/i.test(
        msg
      );

      if (!historyRemove && blockedByPayment) {
        notify(
          "error",
          "Pay all prize ranks, Complete the tournament, then remove it from History."
        );
      } else {
        notify(
          "error",
          msg ||
            (historyRemove
              ? "Unable to remove the tournament from History."
              : "Unable to delete the tournament.")
        );
      }
    } finally {
      setActionId("");
    }
  };

  const stats = useMemo(
    () => ({
      total: tournaments.length,
      today: classifiedTournaments.today.length,
      upcoming: classifiedTournaments.upcoming.length,
      history: classifiedTournaments.history.length,
      published: tournaments.filter(
        (item) => item.published && !item.is_hidden
      ).length,
      players: tournaments.reduce(
        (sum, item) => sum + Number(item.joinedPlayers || 0),
        0
      ),
    }),
    [tournaments, classifiedTournaments]
  );

  const sectionInfo = {
    today: {
      title: "Today's Tournaments",
      description: `Matches scheduled for ${today} (IST) plus active Live tournaments.`,
    },
    upcoming: {
      title: "Upcoming Tournaments",
      description: "Scheduled matches for upcoming dates.",
    },
    history: {
      title: "Tournament History",
      description: "Past-date, completed, and cancelled matches.",
    },
  };

  const anyActionRunning =
    loading || refreshing || Boolean(actionId) || Boolean(dailyActionId);

  return (
    <div className="page ca-tm-page">
      {toast && (
        <div
          className={`ca-toast ${
            toast.type === "error" ? "ca-toast--error" : "ca-toast--success"
          }`}
          role={toast.type === "error" ? "alert" : "status"}
        >
          {toast.text}
        </div>
      )}

      <div className="page-header">
        <div>
          <h2 className="page-title">Tournament Management</h2>
          <p className="page-subtitle">
            Create, schedule, publish, and manage BGMI Classic, TDM, and Custom Room tournaments.
          </p>
        </div>

        <div className="page-header-actions">
          <button
            type="button"
            className="btn-refresh"
            onClick={() => loadTournaments(true)}
            disabled={anyActionRunning || !isOnline}
          >
            <IconRefresh size={15} />
            <span>{loading || refreshing ? "Refreshing..." : "Refresh"}</span>
          </button>

          <button
            type="button"
            className="btn-primary"
            onClick={openCreateForm}
            disabled={!isOnline}
          >
            + Create Tournament
          </button>
        </div>
      </div>

      {error && !showForm && (
        <div className="alert alert-error" role="alert">
          <IconAlert size={16} />
          <div style={{ flex: 1 }}>{error}</div>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => loadTournaments(true)}
            disabled={!isOnline}
          >
            Retry
          </button>
        </div>
      )}

      <div className="stat-grid">
        <CardStat
          label="Total Tournaments"
          value={stats.total}
          subtitle="All tournament records"
          accent="crimson"
          icon={IconTrophy}
        />
        <CardStat
          label="Today"
          value={stats.today}
          subtitle="Scheduled & live"
          accent="amber"
          icon={IconClock}
        />
        <CardStat
          label="Published"
          value={stats.published}
          subtitle={`${stats.upcoming} upcoming`}
          accent="green"
          icon={IconMedal}
        />
        <CardStat
          label="Registrations"
          value={stats.players}
          subtitle={`${stats.history} closed / history`}
          accent="crimson"
          icon={IconUsers}
        />
      </div>

      <div className="ca-toolbar">
        <div className="ca-tabs" role="tablist" aria-label="Tournament schedule section">
          {[
            ["today", "Today", stats.today],
            ["upcoming", "Upcoming", stats.upcoming],
            ["history", "History", stats.history],
          ].map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={activeSection === key}
              className={`ca-tab ${activeSection === key ? "active" : ""}`}
              onClick={() => setActiveSection(key)}
            >
              <span>{label}</span>
              <span className="ca-tab-count">{count}</span>
            </button>
          ))}
        </div>

        <div className="ca-tm-filters">
          <div className="ca-search-box">
            <span className="ca-search-icon">
              <IconSearch size={16} />
            </span>
            <input
              type="search"
              className="ca-search-input"
              placeholder="Search name or tournament ID..."
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              aria-label="Search tournaments"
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

          <select
            className="ca-select ca-tm-filter-select"
            value={filterType}
            onChange={(event) => setFilterType(event.target.value)}
            aria-label="Filter by type"
          >
            <option value="All">All Types</option>
            <option value="Classic">Classic</option>
            <option value="TDM">TDM</option>
            <option value="Custom Room">Custom Room</option>
          </select>

          <select
            className="ca-select ca-tm-filter-select"
            value={filterStatus}
            onChange={(event) => setFilterStatus(event.target.value)}
            aria-label="Filter by status"
          >
            <option value="All">All Statuses</option>
            {[...STATUSES, "Completed"].map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="ca-panel ca-tm-section-bar">
        <div>
          <h3>{sectionInfo[activeSection].title}</h3>
          <p className="page-subtitle">{sectionInfo[activeSection].description}</p>
        </div>
        <span className="ca-badge ca-badge--neutral tabular-nums">
          IST {today}
        </span>
      </div>

      {loading ? (
        <div className="ca-panel">
          <div className="ca-skeleton ca-skeleton-row" />
          <div className="ca-skeleton ca-skeleton-row" />
          <div className="ca-skeleton ca-skeleton-row" />
          {slowLoad && (
            <p className="page-subtitle" style={{ marginTop: 12 }}>
              The tournament backend is waking up; initial load may take up to a minute.
            </p>
          )}
        </div>
      ) : (
        <div className="table-container">
          <table className="data-table ca-tm-table">
            <thead>
              <tr>
                <th>Tournament</th>
                <th>Format</th>
                <th>Entry / Prize</th>
                <th>Players</th>
                <th>Status</th>
                <th>Visibility</th>
                <th>Daily Repeat</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredTournaments.length === 0 ? (
                <tr>
                  <td colSpan="8">
                    <div className="ca-empty-state">
                      <h4>No tournaments found</h4>
                      <p>
                        {search || filterType !== "All" || filterStatus !== "All"
                          ? "Try clearing your search or status filters."
                          : activeSection === "today"
                          ? "No tournaments are scheduled for today yet."
                          : activeSection === "upcoming"
                          ? "No upcoming tournaments scheduled."
                          : "Tournament history is empty."}
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                visibleTournaments.map((tournament) => {
                  const busy = actionId === tournament.id;
                  const dailyBusy = dailyActionId === tournament.id;
                  const dailyActive = Boolean(dailyRules[tournament.id]?.active);
                  const nextDailyDate =
                    dailyRules[tournament.id]?.next_run_date || "";
                  const isSettled = isSettledTournament(tournament);
                  const isLocked = isLockedStatus(tournament.status) || isSettled;
                  const displayStatus =
                    isSettled && !isLockedStatus(tournament.status)
                      ? "Completed"
                      : tournament.status || "Draft";
                  const isVisible =
                    Boolean(tournament.published) && !tournament.is_hidden;

                  const visBadge = tournament.is_hidden
                    ? "ca-badge--danger"
                    : tournament.published
                    ? "ca-badge--success"
                    : "ca-badge--warning";

                  return (
                    <tr key={tournament.id}>
                      <td>
                        <div className="ca-tm-title-cell">
                          <strong>{tournament.name}</strong>
                          <span className="mono ca-tm-id">#{tournament.id}</span>
                          {tournament.date && (
                            <small className="tabular-nums">
                              {String(tournament.date).slice(0, 10)}
                              {tournament.time
                                ? ` • ${getTimeInput(tournament.time)}`
                                : ""}
                            </small>
                          )}
                        </div>
                      </td>

                      <td>
                        <div className="ca-tm-format-cell">
                          <span className="ca-badge ca-badge--neutral">
                            {tournament.type || "Classic"}
                          </span>
                          <small>
                            {tournament.mode || "—"} · {tournament.map || "—"}
                          </small>
                        </div>
                      </td>

                      <td>
                        <div className="ca-tm-money-cell tabular-nums">
                          <strong>{formatINR(tournament.entryFee)}</strong>
                          {isSoloDynamicMode(tournament) ? (
                            <small>
                              Top 10 Reward Points · Base:{" "}
                              {formatINR(
                                calculateSoloPayouts(
                                  Number(tournament.entryFee || 0) *
                                    Number(tournament.joinedPlayers || 0),
                                  Number(tournament.joinedPlayers || 0)
                                ).pool
                              )}
                            </small>
                          ) : (
                            <small>Prize: {formatINR(tournament.prizePool)}</small>
                          )}
                        </div>
                      </td>

                      <td className="tabular-nums">
                        <strong>{tournament.joinedPlayers || 0}</strong>
                        <span className="ca-tm-slots">
                          {" / "}
                          {tournament.totalSlots || 50}
                        </span>
                      </td>

                      <td>
                        <select
                          className="ca-select ca-tm-status-select"
                          data-status={displayStatus}
                          value={displayStatus}
                          disabled={busy || isLocked || !isOnline}
                          aria-label={`Status of ${tournament.name}`}
                          onChange={(event) =>
                            changeStatus(tournament, event.target.value)
                          }
                        >
                          {STATUSES.map((status) => (
                            <option key={status} value={status}>
                              {status}
                            </option>
                          ))}
                          <option value="Completed" disabled>
                            Completed (Locked)
                          </option>
                        </select>
                      </td>

                      <td>
                        <span className={`ca-badge ${visBadge}`}>
                          {getVisibilityLabel(tournament)}
                        </span>
                      </td>

                      <td>
                        <div className="ca-tm-daily-cell">
                          <button
                            type="button"
                            className={`ca-tm-sm-btn ${
                              dailyActive ? "btn-success" : "btn-secondary"
                            }`}
                            onClick={() => toggleDailyRepeat(tournament)}
                            disabled={busy || dailyBusy || isLocked || !isOnline}
                          >
                            {dailyBusy
                              ? "Wait..."
                              : dailyActive
                              ? "Daily ON"
                              : "Daily OFF"}
                          </button>
                          {dailyActive && nextDailyDate && (
                            <small className="tabular-nums">
                              Next: {nextDailyDate}
                            </small>
                          )}
                        </div>
                      </td>

                      <td>
                        <div className="ca-tm-actions">
                          <Link
                            to={`/tournament/${encodeURIComponent(tournament.id)}`}
                            className="btn-secondary ca-tm-sm-btn"
                          >
                            <IconMedal size={13} />
                            <span>Players</span>
                          </Link>

                          <Link
                            to="/rooms"
                            className="btn-secondary ca-tm-sm-btn"
                          >
                            <IconKey size={13} />
                            <span>Room</span>
                          </Link>

                          <button
                            type="button"
                            className="btn-secondary ca-tm-sm-btn"
                            onClick={() => openEditForm(tournament)}
                            disabled={busy || isLocked || !isOnline}
                          >
                            Edit
                          </button>

                          <button
                            type="button"
                            className={`ca-tm-sm-btn ${
                              isVisible ? "btn-secondary" : "btn-success"
                            }`}
                            onClick={() => changeVisibility(tournament)}
                            disabled={busy || isLocked || !isOnline}
                          >
                            {busy ? "..." : isVisible ? "Hide" : "Publish"}
                          </button>

                          <button
                            type="button"
                            className="btn-secondary ca-tm-sm-btn"
                            onClick={() => duplicateTournament(tournament)}
                            disabled={busy || !isOnline}
                          >
                            Duplicate
                          </button>

                          <button
                            type="button"
                            className="btn-danger ca-tm-sm-btn"
                            onClick={() => deleteTournament(tournament)}
                            disabled={busy || !isOnline}
                          >
                            {isClosedHistoryTournament(tournament)
                              ? "Remove from History"
                              : "Delete"}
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
      )}

      {remainingCount > 0 && (
        <div className="ca-pagination">
          <span className="tabular-nums">
            Showing {visibleTournaments.length} of {filteredTournaments.length}{" "}
            matching tournaments
          </span>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
          >
            Show More ({remainingCount} remaining)
          </button>
        </div>
      )}

      {showForm && (
        <div
          className="ca-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="tm-form-title"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeForm();
          }}
        >
          <div className="ca-modal-card ca-modal-card--wide">
            <div className="ca-modal-header">
              <div>
                <h3 id="tm-form-title">
                  {editingId ? "Edit Tournament" : "Create Tournament"}
                </h3>
                <p className="page-subtitle">
                  {editingId
                    ? `Editing tournament #${editingId}`
                    : "New tournaments are created in Draft visibility until published."}
                </p>
              </div>

              <button
                type="button"
                className="ca-icon-btn"
                onClick={closeForm}
                disabled={saving}
                aria-label="Close form"
              >
                <IconClose size={16} />
              </button>
            </div>

            {error && (
              <div className="alert alert-error" role="alert">
                <IconAlert size={16} />
                <div>{error}</div>
              </div>
            )}

            <form onSubmit={handleSubmit}>
              <div className="ca-tm-form-grid">
                <label className="ca-tm-field ca-tm-field--full">
                  <span>Tournament Name *</span>
                  <input
                    className="ca-input"
                    name="name"
                    value={form.name}
                    onChange={updateField}
                    placeholder="Enter tournament title"
                    maxLength={80}
                    required
                  />
                </label>

                <label className="ca-tm-field">
                  <span>Tournament Type *</span>
                  <select
                    className="ca-select"
                    name="type"
                    value={form.type}
                    onChange={updateField}
                  >
                    <option value="Classic">Classic</option>
                    <option value="TDM">TDM</option>
                    <option value="Custom Room">Custom Room</option>
                  </select>
                </label>

                <label className="ca-tm-field">
                  <span>{form.type === "TDM" ? "TDM Format" : "Game Mode"}</span>
                  <select
                    className="ca-select"
                    name="mode"
                    value={form.mode}
                    onChange={updateField}
                  >
                    {form.type === "TDM" ? (
                      TDM_MODES.map((item) => (
                        <option key={item.value} value={item.value}>
                          {item.value}
                        </option>
                      ))
                    ) : (
                      <>
                        <option>Solo</option>
                        <option>Duo</option>
                        <option>Squad</option>
                      </>
                    )}
                  </select>
                </label>

                <label className="ca-tm-field">
                  <span>Map</span>
                  <select
                    className="ca-select"
                    name="map"
                    value={form.map}
                    onChange={updateField}
                  >
                    {(form.type === "TDM" ? TDM_MAPS : CLASSIC_MAPS).map(
                      (map) => (
                        <option key={map} value={map}>
                          {map}
                        </option>
                      )
                    )}
                  </select>
                </label>

                <label className="ca-tm-field">
                  <span>Tournament Date *</span>
                  <input
                    className="ca-input"
                    type="date"
                    name="date"
                    value={form.date}
                    min={editingId ? undefined : today}
                    onChange={updateField}
                    required
                  />
                </label>

                <label className="ca-tm-field">
                  <span>Tournament Time (IST) *</span>
                  <input
                    className="ca-input"
                    type="time"
                    name="time"
                    value={form.time}
                    onChange={updateField}
                    required
                  />
                </label>

                <label className="ca-tm-field">
                  <span>
                    {isSoloForm
                      ? "Entry Fee Per Player (INR, > 0) *"
                      : "Entry Fee Per Player (INR)"}
                  </span>
                  <input
                    className="ca-input"
                    type="number"
                    name="entryFee"
                    min={isSoloForm ? "0.01" : "0"}
                    step="0.01"
                    value={form.entryFee}
                    onChange={updateField}
                    required
                  />
                </label>

                {!isSoloForm && (
                  <label className="ca-tm-field">
                    <span>Winner Prize (INR)</span>
                    <input
                      className="ca-input"
                      type="number"
                      name="prizePool"
                      min="0"
                      step="0.01"
                      value={form.prizePool}
                      onChange={updateField}
                      required
                    />
                  </label>
                )}

                {!isSoloForm && form.type !== "TDM" && (
                  <label className="ca-tm-field">
                    <span>Per Kill (INR)</span>
                    <input
                      className="ca-input"
                      type="number"
                      name="perKill"
                      min="0"
                      step="0.01"
                      value={form.perKill}
                      onChange={updateField}
                      required
                    />
                  </label>
                )}

                <label className="ca-tm-field">
                  <span>
                    {form.type === "TDM"
                      ? "Total Players (Auto)"
                      : "Total Slots"}
                  </span>
                  <input
                    className="ca-input"
                    type="number"
                    name="totalSlots"
                    min="1"
                    step="1"
                    value={form.totalSlots}
                    onChange={updateField}
                    readOnly={form.type === "TDM"}
                    required
                  />
                </label>

                <label className="ca-tm-field">
                  <span>Tournament Status</span>
                  <select
                    className="ca-select"
                    name="status"
                    value={form.status}
                    onChange={updateField}
                  >
                    {STATUSES.map((status) => (
                      <option key={status} value={status}>
                        {status}
                      </option>
                    ))}
                  </select>
                </label>

                {!isSoloForm && (
                  <div className="ca-tm-field ca-tm-field--full">
                    <span>Collection &amp; Commission Preview</span>
                    <div className="ca-tm-commission">
                      <div>
                        <small>Max Collection</small>
                        <strong className="tabular-nums">
                          {formatINR(commissionPreview.collection)}
                        </strong>
                      </div>
                      <div>
                        <small>Winner Prize</small>
                        <strong className="tabular-nums">
                          {formatINR(form.prizePool)}
                        </strong>
                      </div>
                      <div>
                        <small>Admin Commission</small>
                        <strong
                          className={`tabular-nums ${
                            commissionPreview.valid ? "ok" : "bad"
                          }`}
                        >
                          {formatINR(commissionPreview.commission)}
                        </strong>
                      </div>
                    </div>
                    {!commissionPreview.valid && (
                      <small className="ca-tm-error-hint">
                        Prize pool exceeds maximum possible entry collection.
                      </small>
                    )}
                  </div>
                )}

                <label className="ca-tm-field ca-tm-field--full">
                  <span>Banner Image URL</span>
                  <input
                    className="ca-input"
                    type="url"
                    name="image"
                    value={form.image}
                    onChange={updateField}
                    placeholder="https://example.com/tournament.webp"
                  />
                </label>

                <label className="ca-tm-field ca-tm-field--full">
                  <span>Description / Rules</span>
                  <textarea
                    className="ca-textarea"
                    name="description"
                    rows="3"
                    value={form.description}
                    onChange={updateField}
                    placeholder="Tournament rules and match guidelines..."
                  />
                </label>
              </div>

              <div className="ca-modal-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={closeForm}
                  disabled={saving}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={saving || !commissionPreview.valid || !isOnline}
                >
                  {saving
                    ? "Saving..."
                    : editingId
                    ? "Save Changes"
                    : "Create Tournament"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(confirmState)}
        title={confirmState?.title || "Confirm Action"}
        message={confirmState?.message}
        confirmLabel={confirmState?.confirmText || "Confirm"}
        variant={confirmState?.variant || "danger"}
        onConfirm={() => closeConfirm(true)}
        onCancel={() => closeConfirm(false)}
      />
    </div>
  );
};

export default TournamentManagement;