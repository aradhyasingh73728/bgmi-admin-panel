import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useNavigate } from "react-router-dom";
import CardStat from "../components/CardStat";
import ConfirmModal from "../components/ConfirmModal";
import {
  IconClose,
  IconCopy,
  IconKey,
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
import { useDebounce } from "../utils/security";
import "./RoomManagement.css";

const isLocalhost =
  window.location.hostname === "localhost" ||
  window.location.hostname === "127.0.0.1";

const ADMIN_API_BASE = (
  isLocalhost
    ? "http://localhost:5004"
    : "https://bgmi-admin-dashboard-server-5004.onrender.com"
).replace(/\/+$/, "");

const TOURNAMENT_API_BASE = getTournamentApiBase();

const MAX_FIELD_LENGTH = 64;

const getTournamentId = (tournament) =>
  String(tournament?.id || tournament?.tournament_id || "");

const getTournamentName = (tournament) =>
  tournament?.name || tournament?.tournament_name || "Tournament";

const pickNumber = (data, keys) => {
  for (const key of keys) {
    const value = data?.[key];
    if (
      value !== undefined &&
      value !== null &&
      value !== "" &&
      Number.isFinite(Number(value))
    ) {
      return Number(value);
    }
  }
  return 0;
};

const getPlayerCount = (data) =>
  pickNumber(data, [
    "playersUpdated",
    "updatedPlayers",
    "players_updated",
    "updated_players",
    "participantCount",
    "joinedPlayers",
    "joinedCount",
    "totalPlayers",
    "count",
  ]);

const getNotificationCount = (data) =>
  pickNumber(data, [
    "notificationsSent",
    "notificationsCreated",
    "notificationCount",
    "notifications_created",
  ]);

const normalizeRoomData = (data) => ({
  roomId: data?.roomId || data?.room_id || "",
  roomPassword:
    data?.roomPassword || data?.password || data?.room_password || "",
  participantCount: getPlayerCount(data),
});

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

const RoomManagement = () => {
  const navigate = useNavigate();
  const isOnline = useOnlineStatus();

  const [tournaments, setTournaments] = useState([]);
  const [selectedTournament, setSelectedTournament] = useState(null);
  const [searchId, setSearchId] = useState("");
  const debouncedSearch = useDebounce(searchId, 200);

  const [roomId, setRoomId] = useState("");
  const [password, setPassword] = useState("");
  const [participantCount, setParticipantCount] = useState(0);
  const [roomPublished, setRoomPublished] = useState(false);

  const [loading, setLoading] = useState(true);
  const [roomLoading, setRoomLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [roomMap, setRoomMap] = useState({});

  const [toast, setToast] = useState(null);
  const [confirmState, setConfirmState] = useState(null);

  const confirmResolver = useRef(null);
  const selectedIdRef = useRef("");
  const roomRequestRef = useRef(0);
  const panelRef = useRef(null);

  selectedIdRef.current = selectedTournament?.id || "";
  const busy = saving || clearing;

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

  const getJsonResponse = useCallback(
    async (response) => {
      const text = await response.text();
      let data = {};
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        throw new Error("The server returned an invalid response.");
      }

      if (response.status === 401) {
        logoutAdmin(navigate);
        throw new Error("Admin session expired. Please log in again.");
      }

      if (response.status === 403) {
        throw new Error("You do not have permission to perform this action.");
      }

      if (!response.ok || data.success === false) {
        throw new Error(
          data?.error ||
            data?.message ||
            `Request failed with status ${response.status}.`
        );
      }

      return data;
    },
    [navigate]
  );

  const requireToken = useCallback(() => {
    const token = getAdminToken();
    if (!token) {
      logoutAdmin(navigate);
      throw new Error("Admin token not found. Please log in again.");
    }
    return token;
  }, [navigate]);

  const fetchRoomDetails = useCallback(
    async (tournamentId) => {
      const response = await fetch(
        `${ADMIN_API_BASE}/admin/rooms/${encodeURIComponent(tournamentId)}`,
        {
          method: "GET",
          headers: { Authorization: `Bearer ${requireToken()}` },
        }
      );

      return normalizeRoomData(await getJsonResponse(response));
    },
    [getJsonResponse, requireToken]
  );

  const resetRoomForm = () => {
    setRoomId("");
    setPassword("");
    setParticipantCount(0);
    setRoomPublished(false);
  };

  const fetchTournaments = useCallback(
    async (showLoader = true) => {
      if (navigator.onLine === false) {
        setLoading(false);
        notify("error", "Offline mode — reconnect to load room status.");
        return;
      }

      try {
        if (showLoader) setLoading(true);

        const response = await fetch(`${TOURNAMENT_API_BASE}/api/tournaments`);
        const data = await getJsonResponse(response);
        const list = Array.isArray(data.tournaments) ? data.tournaments : [];

        const currentList = list
          .map((tournament) => ({
            ...tournament,
            id: getTournamentId(tournament),
          }))
          .filter((tournament) => tournament.id);

        setTournaments(currentList);

        if (
          selectedIdRef.current &&
          !currentList.some((item) => item.id === selectedIdRef.current)
        ) {
          setSelectedTournament(null);
          resetRoomForm();
        }

        const roomEntries = await Promise.all(
          currentList.map(async (tournament) => {
            try {
              return [tournament.id, await fetchRoomDetails(tournament.id)];
            } catch {
              return [tournament.id, null];
            }
          })
        );

        setRoomMap(Object.fromEntries(roomEntries));
      } catch (error) {
        notify("error", error.message || "Unable to load tournaments.");
      } finally {
        setLoading(false);
      }
    },
    [fetchRoomDetails, getJsonResponse, notify]
  );

  useEffect(() => {
    fetchTournaments(true);
  }, [fetchTournaments]);

  const filteredTournaments = useMemo(() => {
    const search = debouncedSearch.trim().toLowerCase();
    if (!search) return tournaments;

    return tournaments.filter(
      (tournament) =>
        String(tournament.id || "").toLowerCase().includes(search) ||
        getTournamentName(tournament).toLowerCase().includes(search)
    );
  }, [tournaments, debouncedSearch]);

  const publishedCount = useMemo(
    () =>
      tournaments.filter(
        (tournament) =>
          roomMap[tournament.id]?.roomId && roomMap[tournament.id]?.roomPassword
      ).length,
    [tournaments, roomMap]
  );

  const loadRoomDetails = async (tournament) => {
    const tournamentId = getTournamentId(tournament);
    if (!tournamentId || !isOnline) return;

    const requestId = ++roomRequestRef.current;

    setSelectedTournament({ ...tournament, id: tournamentId });
    resetRoomForm();

    setTimeout(() => {
      panelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 50);

    try {
      setRoomLoading(true);
      const data = await fetchRoomDetails(tournamentId);
      if (requestId !== roomRequestRef.current) return;

      setRoomId(data.roomId);
      setPassword(data.roomPassword);
      setParticipantCount(data.participantCount);
      setRoomPublished(Boolean(data.roomId && data.roomPassword));
      setRoomMap((previous) => ({ ...previous, [tournamentId]: data }));
    } catch (error) {
      if (requestId !== roomRequestRef.current) return;
      notify("error", error.message || "Unable to load room details.");
    } finally {
      if (requestId === roomRequestRef.current) setRoomLoading(false);
    }
  };

  const closePanel = () => {
    if (busy) return;
    roomRequestRef.current += 1;
    setSelectedTournament(null);
    resetRoomForm();
  };

  const copyValue = async (label, value) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      notify("success", `${label} copied to clipboard.`);
    } catch {
      notify("error", `Unable to copy ${label.toLowerCase()}.`);
    }
  };

  const handleSaveRoom = async (event) => {
    event.preventDefault();
    if (busy || !isOnline) return;

    if (!selectedTournament) {
      notify("error", "Please select a tournament first.");
      return;
    }

    const selectedId = selectedTournament.id;
    const cleanRoomId = roomId.trim();
    const cleanPassword = password.trim();

    if (!cleanRoomId) {
      notify("error", "Please enter the BGMI Room ID.");
      return;
    }

    if (!cleanPassword) {
      notify("error", "Please enter the BGMI Room Password.");
      return;
    }

    if (roomPublished) {
      const confirmed = await askConfirm({
        title: "Update and re-share room?",
        message: `Updated Room ID and Password will be sent to ${plural(
          participantCount,
          "joined player"
        )} of "${getTournamentName(selectedTournament)}".`,
        confirmText: "Update & Share",
        variant: "primary",
      });

      if (!confirmed) return;
    }

    let roomSaved = false;

    try {
      setSaving(true);
      const adminToken = requireToken();

      const saveResponse = await fetch(
        `${ADMIN_API_BASE}/admin/rooms/${encodeURIComponent(selectedId)}`,
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            roomId: cleanRoomId,
            password: cleanPassword,
          }),
        }
      );

      await getJsonResponse(saveResponse);
      roomSaved = true;

      const shareResponse = await fetch(
        `${TOURNAMENT_API_BASE}/api/admin/tournaments/${encodeURIComponent(
          selectedId
        )}/share-room`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            room_id: cleanRoomId,
            room_password: cleanPassword,
          }),
        }
      );

      const shareData = await getJsonResponse(shareResponse);

      let freshRoomData = null;
      try {
        freshRoomData = await fetchRoomDetails(selectedId);
      } catch {
        freshRoomData = null;
      }

      const finalRoomData = {
        roomId: freshRoomData?.roomId || cleanRoomId,
        roomPassword: freshRoomData?.roomPassword || cleanPassword,
        participantCount: freshRoomData
          ? freshRoomData.participantCount
          : getPlayerCount(shareData),
      };

      if (selectedIdRef.current === selectedId) {
        setRoomId(finalRoomData.roomId);
        setPassword(finalRoomData.roomPassword);
        setParticipantCount(finalRoomData.participantCount);
        setRoomPublished(true);
      }

      setRoomMap((previous) => ({ ...previous, [selectedId]: finalRoomData }));

      const updatedPlayers = getPlayerCount(shareData);
      const notificationsCreated = getNotificationCount(shareData);

      notify(
        "success",
        `Room saved and shared. ${plural(
          updatedPlayers,
          "player"
        )} updated, ${plural(notificationsCreated, "notification")} sent.`
      );
    } catch (error) {
      if (roomSaved) {
        notify(
          "error",
          `Room details saved, but sharing failed: ${error.message}`
        );
        setRoomPublished(true);
        setRoomMap((previous) => ({
          ...previous,
          [selectedId]: {
            roomId: cleanRoomId,
            roomPassword: cleanPassword,
            participantCount,
          },
        }));
      } else {
        notify("error", error.message || "Unable to save the room details.");
      }
    } finally {
      setSaving(false);
    }
  };

  const handleClearRoom = async () => {
    if (busy || !isOnline) return;

    if (!selectedTournament) {
      notify("error", "Please select a tournament first.");
      return;
    }

    const selectedId = selectedTournament.id;

    const confirmed = await askConfirm({
      title: "Clear room details?",
      message: `Room ID and Password will be removed for all ${plural(
        participantCount,
        "joined player"
      )} of "${getTournamentName(selectedTournament)}".`,
      confirmText: "Clear Room",
      variant: "danger",
    });

    if (!confirmed) return;

    try {
      setClearing(true);

      const response = await fetch(
        `${ADMIN_API_BASE}/admin/rooms/${encodeURIComponent(selectedId)}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${requireToken()}` },
        }
      );

      const data = await getJsonResponse(response);
      const clearedCount = getPlayerCount(data);

      let finalCount = 0;
      try {
        finalCount = (await fetchRoomDetails(selectedId)).participantCount;
      } catch {
        finalCount = 0;
      }

      if (selectedIdRef.current === selectedId) {
        setRoomId("");
        setPassword("");
        setRoomPublished(false);
        setParticipantCount(finalCount);
      }

      setRoomMap((previous) => ({
        ...previous,
        [selectedId]: {
          roomId: "",
          roomPassword: "",
          participantCount: finalCount,
        },
      }));

      notify(
        "success",
        `Room details cleared. ${plural(clearedCount, "player")} updated.`
      );
    } catch (error) {
      notify("error", error.message || "Unable to clear room details.");
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="page ca-rm-page">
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
          <h2 className="page-title">Room ID &amp; Password Control</h2>
          <p className="page-subtitle">
            Publish and update BGMI custom room credentials and notify joined players immediately.
          </p>
        </div>

        <button
          type="button"
          className="btn-refresh"
          onClick={() => fetchTournaments(true)}
          disabled={loading || busy || !isOnline}
        >
          <IconRefresh size={15} />
          <span>{loading ? "Loading..." : "Refresh"}</span>
        </button>
      </div>

      <div className="stat-grid">
        <CardStat
          label="Active Tournaments"
          value={tournaments.length}
          subtitle="Listed for players"
          accent="crimson"
          icon={IconTrophy}
        />
        <CardStat
          label="Rooms Published"
          value={publishedCount}
          subtitle="Credentials shared"
          accent="green"
          icon={IconKey}
        />
        <CardStat
          label="Awaiting Room"
          value={Math.max(tournaments.length - publishedCount, 0)}
          subtitle="Pending room assignment"
          accent="amber"
          icon={IconUsers}
        />
      </div>

      <div className="ca-toolbar">
        <div className="ca-search-box">
          <span className="ca-search-icon">
            <IconSearch size={16} />
          </span>
          <input
            type="text"
            className="ca-search-input"
            placeholder="Search tournament ID or name..."
            value={searchId}
            onChange={(event) => setSearchId(event.target.value)}
            aria-label="Search tournaments"
          />
          {searchId && (
            <button
              type="button"
              className="ca-search-clear"
              onClick={() => setSearchId("")}
              aria-label="Clear search"
            >
              <IconClose size={14} />
            </button>
          )}
        </div>

        <span className="ca-badge ca-badge--neutral tabular-nums">
          Showing {filteredTournaments.length} of {tournaments.length}
        </span>
      </div>

      {loading ? (
        <div className="ca-panel">
          <div className="ca-skeleton ca-skeleton-row" />
          <div className="ca-skeleton ca-skeleton-row" />
          <div className="ca-skeleton ca-skeleton-row" />
        </div>
      ) : (
        <div className="table-container">
          <table className="data-table ca-rm-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Tournament</th>
                <th>ID</th>
                <th>Mode / Map</th>
                <th>Joined</th>
                <th>Room Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredTournaments.length === 0 ? (
                <tr>
                  <td colSpan="7">
                    <div className="ca-empty-state">
                      <h4>No Tournaments Available</h4>
                      <p>
                        {searchId.trim()
                          ? "No tournaments match your search."
                          : "No active Home Page tournaments found."}
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredTournaments.map((tournament, index) => {
                  const room = roomMap[tournament.id];
                  const hasRoom = Boolean(room?.roomId && room?.roomPassword);
                  const isSelected = selectedTournament?.id === tournament.id;

                  return (
                    <tr
                      key={tournament.id}
                      className={isSelected ? "ca-rm-selected-row" : ""}
                    >
                      <td className="mono tabular-nums">{index + 1}</td>
                      <td>
                        <strong>{getTournamentName(tournament)}</strong>
                      </td>
                      <td>
                        <span className="mono ca-rm-id">#{tournament.id}</span>
                      </td>
                      <td>
                        {tournament.mode || tournament.game_mode || "—"} ·{" "}
                        {tournament.map || "—"}
                      </td>
                      <td className="tabular-nums">
                        <strong>{Number(room?.participantCount ?? 0)}</strong>
                      </td>
                      <td>
                        <span
                          className={`ca-badge ${
                            hasRoom ? "ca-badge--success" : "ca-badge--warning"
                          }`}
                        >
                          {hasRoom ? "Published" : "Not Published"}
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className={`ca-rm-sm-btn ${
                            isSelected ? "btn-primary" : "btn-secondary"
                          }`}
                          disabled={roomLoading || busy || !isOnline}
                          onClick={() => loadRoomDetails(tournament)}
                        >
                          {isSelected ? "Selected" : "Manage Room"}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {selectedTournament && (
        <section className="ca-panel ca-rm-panel" ref={panelRef}>
          <div className="ca-modal-header">
            <div>
              <h3>Manage Tournament Room</h3>
              <p className="page-subtitle">
                {getTournamentName(selectedTournament)} · #{selectedTournament.id}
              </p>
            </div>

            <button
              type="button"
              className="ca-icon-btn"
              onClick={closePanel}
              disabled={busy}
              aria-label="Close room panel"
            >
              <IconClose size={16} />
            </button>
          </div>

          <div className="ca-rm-summary-grid">
            <div>
              <span>Tournament</span>
              <strong>{getTournamentName(selectedTournament)}</strong>
            </div>
            <div>
              <span>Tournament ID</span>
              <strong className="mono">#{selectedTournament.id}</strong>
            </div>
            <div>
              <span>Joined Players</span>
              <strong className="tabular-nums">{participantCount}</strong>
            </div>
            <div>
              <span>Room Status</span>
              <strong className={roomPublished ? "ok" : "warn"}>
                {roomPublished ? "Published" : "Not Published"}
              </strong>
            </div>
          </div>

          {roomLoading ? (
            <div className="ca-skeleton ca-skeleton-row" />
          ) : (
            <form className="ca-rm-form" onSubmit={handleSaveRoom}>
              <div className="ca-rm-form-grid">
                <label className="ca-rm-field">
                  <span>BGMI Room ID *</span>
                  <div className="ca-rm-input-row">
                    <input
                      type="text"
                      className="ca-input mono"
                      name="roomId"
                      placeholder="Enter BGMI Room ID"
                      value={roomId}
                      maxLength={MAX_FIELD_LENGTH}
                      autoComplete="off"
                      onChange={(event) => setRoomId(event.target.value)}
                      disabled={busy || !isOnline}
                    />
                    <button
                      type="button"
                      className="ca-icon-btn"
                      onClick={() => copyValue("Room ID", roomId.trim())}
                      disabled={!roomId.trim()}
                      aria-label="Copy Room ID"
                    >
                      <IconCopy size={15} />
                    </button>
                  </div>
                </label>

                <label className="ca-rm-field">
                  <span>BGMI Room Password *</span>
                  <div className="ca-rm-input-row">
                    <input
                      type="text"
                      className="ca-input mono"
                      name="password"
                      placeholder="Enter BGMI Room Password"
                      value={password}
                      maxLength={MAX_FIELD_LENGTH}
                      autoComplete="off"
                      onChange={(event) => setPassword(event.target.value)}
                      disabled={busy || !isOnline}
                    />
                    <button
                      type="button"
                      className="ca-icon-btn"
                      onClick={() => copyValue("Password", password.trim())}
                      disabled={!password.trim()}
                      aria-label="Copy Password"
                    >
                      <IconCopy size={15} />
                    </button>
                  </div>
                </label>
              </div>

              <div className="ca-rm-actions">
                <button
                  type="button"
                  className="btn-danger"
                  onClick={handleClearRoom}
                  disabled={busy || !roomPublished || !isOnline}
                >
                  {clearing ? "Clearing..." : "Clear Room"}
                </button>

                <button
                  type="submit"
                  className="btn-primary"
                  disabled={
                    busy ||
                    !roomId.trim() ||
                    !password.trim() ||
                    !isOnline
                  }
                >
                  {saving
                    ? "Saving and Sharing..."
                    : roomPublished
                    ? "Update & Share Room"
                    : "Publish & Share Room"}
                </button>
              </div>

              {participantCount === 0 && (
                <p className="page-subtitle" style={{ marginTop: 10 }}>
                  Note: No players have joined this match yet, so no push notifications will be dispatched.
                </p>
              )}
            </form>
          )}
        </section>
      )}

      <ConfirmModal
        open={Boolean(confirmState)}
        title={confirmState?.title || "Confirm"}
        message={confirmState?.message}
        confirmLabel={confirmState?.confirmText || "Confirm"}
        variant={confirmState?.variant || "danger"}
        loading={busy}
        onConfirm={() => closeConfirm(true)}
        onCancel={() => closeConfirm(false)}
      />
    </div>
  );
};

export default RoomManagement;