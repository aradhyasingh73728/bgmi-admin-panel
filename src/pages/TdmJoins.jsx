import { useState, useEffect, useCallback, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import CardStat from "../components/CardStat";
import ConfirmModal from "../components/ConfirmModal";
import {
  IconClose,
  IconRefresh,
  IconSearch,
  IconSwords,
  IconTrophy,
  IconUsers,
} from "../components/Icons";
import { getAdminToken, logoutAdmin } from "../utils/auth";
import { useOnlineStatus } from "../utils/pwa";
import { formatINR, formatIST, useDebounce } from "../utils/security";
import { isSoloDynamicMode } from "../utils/soloPrize";
import "./TdmJoins.css";

const API_URL = (
  window.location.hostname === "localhost" ||
  window.location.hostname === "127.0.0.1"
    ? "http://localhost:5002"
    : "https://deposit-and-join-tournament-server-5002.onrender.com"
).replace(/\/+$/, "");

const PAGE_SIZE = 25;

const TdmJoins = () => {
  const navigate = useNavigate();
  const isOnline = useOnlineStatus();
  const [joins, setJoins] = useState([]);
  const [rooms, setRooms] = useState({});
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 200);
  const [selectedTournamentId, setSelectedTournamentId] = useState("all");
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [savingTournamentId, setSavingTournamentId] = useState("");
  const [deletingId, setDeletingId] = useState("");
  const [message, setMessage] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);

  useEffect(() => {
    if (!message) return undefined;
    const timer = setTimeout(() => setMessage(null), 5000);
    return () => clearTimeout(timer);
  }, [message]);

  const showMessage = (type, text) => {
    setMessage({ type, text });
  };

  const requestJson = useCallback(
    async (url, options = {}) => {
      const token = getAdminToken();
      if (!token) {
        logoutAdmin(navigate);
        throw new Error("Admin session expired. Please log in again.");
      }

      const headers = {
        Authorization: `Bearer ${token}`,
        ...(options.headers || {}),
      };

      let response;
      try {
        response = await fetch(url, { ...options, headers });
      } catch {
        throw new Error(
          "Unable to connect to the server. Check your internet connection and try again."
        );
      }

      if (response.status === 401 || response.status === 403) {
        logoutAdmin(navigate);
        throw new Error("Admin session expired or unauthorized. Please log in again.");
      }

      let data = {};
      try {
        data = await response.json();
      } catch {
        data = {};
      }

      if (!response.ok) {
        throw new Error(
          response.status >= 500
            ? `Server error (HTTP ${response.status}). Please try again.`
            : data.error ||
              data.message ||
              `Request failed (HTTP ${response.status}). Please check the details.`
        );
      }

      return data;
    },
    [navigate]
  );

  const fetchData = useCallback(async (showLoader = true) => {
    if (navigator.onLine === false) {
      if (showLoader) setLoading(false);
      showMessage("error", "Offline mode — reconnect to load TDM & match joins.");
      return;
    }

    try {
      if (showLoader) setLoading(true);

      const data = await requestJson(`${API_URL}/api/admin/joins`);
      const joinsData = Array.isArray(data.tournamentJoins)
        ? data.tournamentJoins
        : [];

      setJoins(joinsData);

      const roomMap = {};
      joinsData.forEach((join) => {
        const tournamentKey = String(join.tournament_id ?? "");
        if (!(tournamentKey in roomMap)) {
          roomMap[tournamentKey] = {
            roomId: join.room_id || "",
            roomPassword: join.room_password || "",
          };
        }
      });

      setRooms(roomMap);
    } catch (error) {
      showMessage("error", error.message || "Unable to load tournament joins.");
      setJoins([]);
    } finally {
      if (showLoader) setLoading(false);
    }
  }, [requestJson]);

  useEffect(() => {
    fetchData(true);
  }, [fetchData]);

  const groupedFirstRowMap = useMemo(() => {
    const firstMap = {};
    joins.forEach((join) => {
      const tournamentKey = String(join.tournament_id ?? "");
      if (!(tournamentKey in firstMap)) {
        firstMap[tournamentKey] = join.id;
      }
    });
    return firstMap;
  }, [joins]);

  const tournamentOptions = useMemo(() => {
    const map = new Map();
    joins.forEach((join) => {
      const tid = String(join.tournament_id ?? "");
      if (tid && !map.has(tid)) {
        map.set(tid, join.tournament_name || tid);
      }
    });
    return Array.from(map.entries());
  }, [joins]);

  const filteredJoins = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return joins.filter((join) => {
      if (
        selectedTournamentId !== "all" &&
        String(join.tournament_id ?? "") !== selectedTournamentId
      ) {
        return false;
      }
      if (!q) return true;
      return (
        String(join.player_name || "").toLowerCase().includes(q) ||
        String(join.bgmi_id || "").toLowerCase().includes(q) ||
        String(join.profile_name || "").toLowerCase().includes(q) ||
        String(join.profile_id || "").toLowerCase().includes(q) ||
        String(join.tournament_name || "").toLowerCase().includes(q) ||
        String(join.tournament_id || "").toLowerCase().includes(q)
      );
    });
  }, [joins, debouncedSearch, selectedTournamentId]);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, selectedTournamentId]);

  const totalPages = Math.max(1, Math.ceil(filteredJoins.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedJoins = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredJoins.slice(start, start + PAGE_SIZE);
  }, [filteredJoins, safePage]);

  const updateRoomField = (tournamentId, field, value) => {
    const key = String(tournamentId);
    setRooms((previous) => ({
      ...previous,
      [key]: {
        roomId: previous[key]?.roomId || "",
        roomPassword: previous[key]?.roomPassword || "",
        [field]: value,
      },
    }));
  };

  const saveRoom = async (tournamentId) => {
    if (!isOnline) {
      showMessage("error", "Offline mode — connect to save room details.");
      return;
    }

    const key = String(tournamentId);
    const roomData = rooms[key] || { roomId: "", roomPassword: "" };

    if (!roomData.roomId.trim() && !roomData.roomPassword.trim()) {
      showMessage(
        "error",
        "Enter a Room ID or Room Password before saving."
      );
      return;
    }

    try {
      setSavingTournamentId(key);
      setMessage(null);

      const data = await requestJson(
        `${API_URL}/api/admin/set-room-by-tournament`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tournamentId,
            roomId: roomData.roomId.trim(),
            roomPassword: roomData.roomPassword.trim(),
          }),
        }
      );

      showMessage(
        "success",
        typeof data.message === "string" &&
          // eslint-disable-next-line no-control-regex
          /^[\x00-\x7F]*$/.test(data.message)
          ? data.message
          : "Room details saved successfully."
      );

      await fetchData(false);
    } catch (error) {
      showMessage("error", error.message || "Unable to save room details.");
    } finally {
      setSavingTournamentId("");
    }
  };

  const clearRoom = async (tournamentId) => {
    if (!isOnline) {
      showMessage("error", "Offline mode — connect to clear room details.");
      return;
    }

    const key = String(tournamentId);

    try {
      setSavingTournamentId(key);
      setMessage(null);

      await requestJson(`${API_URL}/api/admin/set-room-by-tournament`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tournamentId,
          roomId: "",
          roomPassword: "",
        }),
      });

      showMessage("success", "Room details cleared successfully.");
      await fetchData(false);
    } catch (error) {
      showMessage("error", error.message || "Unable to clear room details.");
    } finally {
      setSavingTournamentId("");
    }
  };

  const deleteUser = async () => {
    if (!confirmDelete?.id || !isOnline) return;
    const id = confirmDelete.id;

    try {
      setDeletingId(String(id));
      setMessage(null);
      setConfirmDelete(null);

      await requestJson(
        `${API_URL}/api/admin/tournament/${encodeURIComponent(id)}`,
        { method: "DELETE" }
      );

      showMessage("success", "Tournament join record deleted successfully.");
      await fetchData(false);
    } catch (error) {
      showMessage("error", error.message || "Unable to delete join record.");
    } finally {
      setDeletingId("");
    }
  };

  const totalPlayers = joins.length;
  const totalTournaments = Object.keys(groupedFirstRowMap).length;

  return (
    <div className="page ca-tdm-page">
      {message && (
        <div
          className={`ca-toast ${
            message.type === "error" ? "ca-toast--error" : "ca-toast--success"
          }`}
          role={message.type === "error" ? "alert" : "status"}
        >
          {message.text}
        </div>
      )}

      <div className="page-header">
        <div>
          <h2 className="page-title">TDM &amp; Match Joins</h2>
          <p className="page-subtitle">
            Inspect registered player entries and configure room credentials per tournament.
          </p>
        </div>

        <button
          type="button"
          className="btn-refresh"
          onClick={() => fetchData(true)}
          disabled={
            loading ||
            Boolean(savingTournamentId) ||
            Boolean(deletingId) ||
            !isOnline
          }
        >
          <IconRefresh size={15} />
          <span>{loading ? "Loading..." : "Refresh"}</span>
        </button>
      </div>

      <div className="stat-grid">
        <CardStat
          label="Joined Players"
          value={totalPlayers}
          subtitle="Total join registrations"
          accent="crimson"
          icon={IconUsers}
        />
        <CardStat
          label="Tournaments"
          value={totalTournaments}
          subtitle="Distinct active matches"
          accent="amber"
          icon={IconSwords}
        />
        <CardStat
          label="Matching Filter"
          value={filteredJoins.length}
          subtitle={`Page ${safePage} of ${totalPages}`}
          accent="green"
          icon={IconTrophy}
        />
      </div>

      <div className="ca-toolbar">
        <div className="ca-search-box">
          <span className="ca-search-icon">
            <IconSearch size={16} />
          </span>
          <input
            type="search"
            className="ca-search-input"
            placeholder="Search player, BGMI ID, profile ID, or match..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search tournament joins"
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
          className="ca-select ca-tdm-filter-select"
          value={selectedTournamentId}
          onChange={(e) => setSelectedTournamentId(e.target.value)}
          aria-label="Filter by tournament"
        >
          <option value="all">All Tournaments ({totalTournaments})</option>
          {tournamentOptions.map(([tid, name]) => (
            <option key={tid} value={tid}>
              {name} ({tid})
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="ca-panel">
          <div className="ca-skeleton ca-skeleton-row" />
          <div className="ca-skeleton ca-skeleton-row" />
          <div className="ca-skeleton ca-skeleton-row" />
        </div>
      ) : (
        <div className="table-container">
          <table className="data-table ca-tdm-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Profile</th>
                <th>Tournament</th>
                <th>Player / BGMI ID</th>
                <th>Entry / Prize</th>
                <th>Mode / Map</th>
                <th>Room ID</th>
                <th>Room Password</th>
                <th>Joined (IST)</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {paginatedJoins.length === 0 ? (
                <tr>
                  <td colSpan="10">
                    <div className="ca-empty-state">
                      <h4>No Tournament Joins Found</h4>
                      <p>
                        {search || selectedTournamentId !== "all"
                          ? "Try clearing your search or tournament filter."
                          : "Player match registrations will appear here."}
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedJoins.map((join, index) => {
                  const tournamentKey = String(join.tournament_id ?? "");
                  const isPrimaryRow =
                    groupedFirstRowMap[tournamentKey] === join.id;
                  const isSaving = savingTournamentId === tournamentKey;
                  const isDeleting = deletingId === String(join.id);
                  const rowIndex = (safePage - 1) * PAGE_SIZE + index + 1;

                  return (
                    <tr key={join.id}>
                      <td className="mono tabular-nums">{rowIndex}</td>

                      <td>
                        <div className="ca-tdm-stack">
                          <strong>{join.profile_name || "N/A"}</strong>
                          <small className="mono">
                            {join.profile_id || "N/A"}
                          </small>
                        </div>
                      </td>

                      <td>
                        <div className="ca-tdm-stack">
                          <strong>{join.tournament_name || "N/A"}</strong>
                          <small className="mono ca-tdm-id">
                            {join.tournament_id || "N/A"}
                          </small>
                        </div>
                      </td>

                      <td>
                        <div className="ca-tdm-stack">
                          <strong>{join.player_name || "N/A"}</strong>
                          <small className="mono">{join.bgmi_id || "N/A"}</small>
                        </div>
                      </td>

                      <td className="tabular-nums">
                        <div className="ca-tdm-stack">
                          <strong>{formatINR(join.entry_fee || 0)}</strong>
                          {isSoloDynamicMode({
                            mode: join.mode || join.team_type,
                            type: join.match_type || join.type,
                          }) ? (
                            <small>Solo Top 10 Points</small>
                          ) : (
                            <small>
                              Prize: {formatINR(join.prize_pool || 0)} · Kill:{" "}
                              {join.per_kill !== null && join.per_kill !== undefined
                                ? formatINR(join.per_kill)
                                : "N/A"}
                            </small>
                          )}
                        </div>
                      </td>

                      <td>
                        <div className="ca-tdm-stack">
                          <span>{join.mode || "Battle Royal"}</span>
                          <small>
                            {join.map || "N/A"} · {join.team_type || "N/A"}
                          </small>
                        </div>
                      </td>

                      <td>
                        <input
                          className="ca-input ca-tdm-room-input mono"
                          type="text"
                          value={rooms[tournamentKey]?.roomId || ""}
                          onChange={(event) =>
                            updateRoomField(
                              join.tournament_id,
                              "roomId",
                              event.target.value
                            )
                          }
                          placeholder="Room ID"
                          aria-label={`Room ID for tournament ${tournamentKey}`}
                          disabled={
                            !isPrimaryRow ||
                            Boolean(savingTournamentId) ||
                            !isOnline
                          }
                        />
                      </td>

                      <td>
                        <input
                          className="ca-input ca-tdm-room-input mono"
                          type="text"
                          value={rooms[tournamentKey]?.roomPassword || ""}
                          onChange={(event) =>
                            updateRoomField(
                              join.tournament_id,
                              "roomPassword",
                              event.target.value
                            )
                          }
                          placeholder="Password"
                          aria-label={`Room password for tournament ${tournamentKey}`}
                          disabled={
                            !isPrimaryRow ||
                            Boolean(savingTournamentId) ||
                            !isOnline
                          }
                        />
                      </td>

                      <td className="tabular-nums">
                        {join.joined_at ? formatIST(join.joined_at) : "N/A"}
                      </td>

                      <td>
                        <div className="ca-tdm-actions">
                          <button
                            type="button"
                            className="btn-success ca-tdm-sm-btn"
                            onClick={() => saveRoom(join.tournament_id)}
                            disabled={
                              !isPrimaryRow ||
                              Boolean(savingTournamentId) ||
                              !isOnline
                            }
                            title={
                              isPrimaryRow
                                ? "Save room details"
                                : "Edit room in first row for this tournament"
                            }
                          >
                            {isSaving ? "..." : "Save"}
                          </button>

                          <button
                            type="button"
                            className="btn-secondary ca-tdm-sm-btn"
                            onClick={() => clearRoom(join.tournament_id)}
                            disabled={
                              !isPrimaryRow ||
                              Boolean(savingTournamentId) ||
                              !isOnline
                            }
                            title={
                              isPrimaryRow
                                ? "Clear room details"
                                : "Edit room in first row for this tournament"
                            }
                          >
                            {isSaving ? "..." : "Clear"}
                          </button>

                          <button
                            type="button"
                            className="btn-danger ca-tdm-sm-btn"
                            onClick={() =>
                              setConfirmDelete({
                                id: join.id,
                                playerName:
                                  join.player_name ||
                                  join.profile_name ||
                                  "this player",
                              })
                            }
                            disabled={Boolean(deletingId) || !isOnline}
                          >
                            {isDeleting ? "..." : "Delete"}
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

      {filteredJoins.length > PAGE_SIZE && (
        <div className="ca-pagination">
          <span className="tabular-nums">
            Page {safePage} of {totalPages} ({filteredJoins.length} records)
          </span>
          <div className="ca-pagination-controls">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={safePage <= 1}
            >
              Previous
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={safePage >= totalPages}
            >
              Next
            </button>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(confirmDelete)}
        title="Delete Join Record?"
        message={`Are you sure you want to remove the join record for ${confirmDelete?.playerName}? This action cannot be undone.`}
        confirmLabel="Yes, Delete"
        variant="danger"
        loading={Boolean(deletingId)}
        onConfirm={deleteUser}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
};

export default TdmJoins;
