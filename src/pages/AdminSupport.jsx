import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useNavigate } from "react-router-dom";
import CardStat from "../components/CardStat";
import {
  IconAlert,
  IconChat,
  IconClose,
  IconRefresh,
  IconSearch,
  IconUsers,
} from "../components/Icons";
import { getAdminToken, logoutAdmin } from "../utils/auth";
import { useOnlineStatus } from "../utils/pwa";
import {
  isSafeImageUrl,
  useDebounce,
  useVisibilityPolling,
} from "../utils/security";
import "./AdminSupport.css";

const isLocalhost =
  window.location.hostname === "localhost" ||
  window.location.hostname === "127.0.0.1" ||
  window.location.hostname === "[::1]";

const API_BASE = (
  isLocalhost
    ? "http://localhost:5006"
    : process.env.REACT_APP_SUPPORT_API_URL ||
      "https://c-support-server-5006.onrender.com"
).replace(/\/$/, "");

const USER_APP_URL = (
  process.env.REACT_APP_USER_APP_URL ||
  (isLocalhost ? "http://localhost:3001" : "")
).replace(/\/$/, "");

const CHAT_POLL_MS = 10000;
const MESSAGE_POLL_MS = 5000;
const TOAST_MS = 5000;
const MAX_MESSAGE_LENGTH = 1000;

const getInitial = (name) =>
  String(name || "U").trim().charAt(0).toUpperCase() || "U";

const getUserAvatar = (chat) => {
  const avatar =
    chat?.profile?.avatar ||
    chat?.user?.avatar ||
    chat?.avatar ||
    chat?.player_avatar ||
    "";

  if (!avatar || typeof avatar !== "string") return "";

  const trimmed = avatar.trim();
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    const resolved = USER_APP_URL ? `${USER_APP_URL}${trimmed}` : "";
    return isSafeImageUrl(resolved) ? resolved : "";
  }

  return isSafeImageUrl(trimmed) ? trimmed : "";
};

const getUserName = (chat) =>
  chat?.profile?.username ||
  chat?.user?.username ||
  chat?.username ||
  chat?.player_name ||
  "Player";

const getUserEmail = (chat) =>
  chat?.profile?.email || chat?.user?.email || chat?.email || "";

const isSameDay = (a, b) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

const parseDate = (value) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const formatTime = (value) => {
  const date = parseDate(value);
  if (!date) return "";
  return date.toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const formatListTime = (value) => {
  const date = parseDate(value);
  if (!date) return "";
  if (isSameDay(date, new Date())) return formatTime(value);
  return date.toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
  });
};

const formatDay = (value) => {
  const date = parseDate(value);
  if (!date) return "";
  const now = new Date();
  const yesterday = new Date();
  yesterday.setDate(now.getDate() - 1);

  if (isSameDay(date, now)) return "Today";
  if (isSameDay(date, yesterday)) return "Yesterday";

  return date.toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
};

const UserAvatar = ({ chat, name }) => {
  const avatarUrl = getUserAvatar(chat);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [avatarUrl]);

  return (
    <div className="ca-sup-avatar">
      {avatarUrl && !imageFailed ? (
        <img
          src={avatarUrl}
          alt={`${name || "Player"} profile`}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setImageFailed(true)}
        />
      ) : (
        getInitial(name)
      )}
    </div>
  );
};

const AdminSupport = () => {
  const navigate = useNavigate();
  const isOnline = useOnlineStatus();

  const [chats, setChats] = useState([]);
  const [activeChat, setActiveChat] = useState(null);
  const [messages, setMessages] = useState([]);

  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 200);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [sending, setSending] = useState(false);

  const [connected, setConnected] = useState(true);
  const [toast, setToast] = useState(null);

  const messagesEndRef = useRef(null);
  const inputRef = useRef(null);
  const connectedRef = useRef(true);
  const activeIdRef = useRef("");
  const scrollStateRef = useRef({ chatId: "", count: 0 });

  const hasToken = Boolean(getAdminToken());
  activeIdRef.current = activeChat?.id ? String(activeChat.id) : "";

  const notify = useCallback((type, text) => {
    setToast({ type, text, id: Date.now() });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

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

      if (response.status === 401) {
        logoutAdmin(navigate);
        throw new Error("Admin session expired. Please log in again.");
      }

      if (response.status === 403) {
        throw new Error("You do not have permission to perform this action.");
      }

      if (!response.ok) {
        throw new Error(
          data.error ||
            data.message ||
            `Request failed with status ${response.status}.`
        );
      }

      return data;
    },
    [navigate]
  );

  const loadChats = useCallback(
    async (mode = "poll") => {
      if (navigator.onLine === false) {
        setLoading(false);
        setRefreshing(false);
        setConnected(false);
        return;
      }

      try {
        if (mode === "initial") setLoading(true);
        if (mode === "manual") setRefreshing(true);

        const data = await apiRequest("/api/admin/support/chats");
        const chatList = Array.isArray(data.chats)
          ? data.chats
          : Array.isArray(data.data)
          ? data.data
          : [];

        setChats(chatList);

        setActiveChat((previous) => {
          if (!previous) return previous;
          const updatedChat = chatList.find(
            (chat) => String(chat.id) === String(previous.id)
          );
          return updatedChat || previous;
        });

        connectedRef.current = true;
        setConnected(true);
      } catch (err) {
        const wasConnected = connectedRef.current;
        connectedRef.current = false;
        setConnected(false);

        if (mode !== "poll" || wasConnected) {
          notify("error", err.message || "Unable to load support chats.");
        }
      } finally {
        if (mode === "initial") setLoading(false);
        if (mode === "manual") setRefreshing(false);
      }
    },
    [apiRequest, notify]
  );

  useEffect(() => {
    if (!hasToken) {
      setLoading(false);
      return;
    }
    loadChats("initial");
  }, [hasToken, loadChats]);

  useVisibilityPolling(
    () => loadChats("poll"),
    CHAT_POLL_MS,
    hasToken && isOnline
  );

  const loadMessages = useCallback(
    async (chatId, showLoading = false) => {
      if (!chatId || navigator.onLine === false) return;

      try {
        if (showLoading) setMessagesLoading(true);

        const data = await apiRequest(
          `/api/admin/support/chats/${encodeURIComponent(chatId)}/messages`
        );

        if (activeIdRef.current !== String(chatId)) return;

        const messageList = Array.isArray(data.messages)
          ? data.messages
          : Array.isArray(data.data)
          ? data.data
          : [];

        setMessages(messageList);
      } catch (err) {
        if (showLoading) {
          notify("error", err.message || "Unable to load messages.");
        }
      } finally {
        if (showLoading) setMessagesLoading(false);
      }
    },
    [apiRequest, notify]
  );

  useEffect(() => {
    if (!activeChat?.id) {
      setMessages([]);
      return undefined;
    }
    loadMessages(activeChat.id, true);
    return undefined;
  }, [activeChat?.id, loadMessages]);

  useVisibilityPolling(
    () => {
      if (activeChat?.id) loadMessages(activeChat.id, false);
    },
    MESSAGE_POLL_MS,
    Boolean(activeChat?.id) && isOnline
  );

  const markMessagesRead = useCallback(
    async (chatId) => {
      if (!chatId || navigator.onLine === false) return;

      try {
        await apiRequest(
          `/api/admin/support/chats/${encodeURIComponent(chatId)}/read`,
          { method: "PUT", body: JSON.stringify({}) }
        );

        setChats((previous) =>
          previous.map((chat) =>
            String(chat.id) === String(chatId)
              ? { ...chat, admin_unread_count: 0 }
              : chat
          )
        );

        setActiveChat((previous) =>
          previous && String(previous.id) === String(chatId)
            ? { ...previous, admin_unread_count: 0 }
            : previous
        );
      } catch {
        // non-blocking read receipt
      }
    },
    [apiRequest]
  );

  const activeUnread = Number(activeChat?.admin_unread_count || 0);

  useEffect(() => {
    if (activeChat?.id && activeUnread > 0) {
      markMessagesRead(activeChat.id);
    }
  }, [activeChat?.id, activeUnread, markMessagesRead]);

  useEffect(() => {
    const chatId = activeChat?.id ? String(activeChat.id) : "";
    const previous = scrollStateRef.current;

    const chatChanged = previous.chatId !== chatId;
    const hasNewMessages = messages.length > previous.count;

    if (chatChanged || hasNewMessages) {
      messagesEndRef.current?.scrollIntoView({
        behavior: chatChanged ? "auto" : "smooth",
        block: "end",
      });
    }

    scrollStateRef.current = { chatId, count: messages.length };
  }, [messages, activeChat?.id]);

  const selectChat = (chat) => {
    if (String(activeChat?.id) === String(chat.id)) return;
    setActiveChat(chat);
    setMessages([]);
    setMessage("");
  };

  const closeChat = () => {
    setActiveChat(null);
    setMessages([]);
    setMessage("");
  };

  const sendMessage = async (event) => {
    event.preventDefault();
    if (!isOnline) {
      notify("error", "Offline mode — reconnect to send support replies.");
      return;
    }

    const text = message.trim();
    if (!text || sending || !activeChat?.id) return;

    const chatId = activeChat.id;

    try {
      setSending(true);

      const data = await apiRequest(
        `/api/admin/support/chats/${encodeURIComponent(chatId)}/messages`,
        {
          method: "POST",
          body: JSON.stringify({ message: text }),
        }
      );

      const newMessage = data.message_data || data.message_record;

      if (activeIdRef.current === String(chatId)) {
        if (newMessage && typeof newMessage === "object") {
          setMessages((previous) => {
            const exists = previous.some(
              (item) => String(item.id) === String(newMessage.id)
            );
            return exists ? previous : [...previous, newMessage];
          });
        } else {
          await loadMessages(chatId, false);
        }

        setMessage("");
      }

      await loadChats("poll");
      inputRef.current?.focus();
    } catch (err) {
      notify("error", err.message || "Unable to send the message.");
    } finally {
      setSending(false);
    }
  };

  const sortedChats = useMemo(
    () =>
      [...chats].sort((a, b) => {
        const timeA = parseDate(a.last_message_at)?.getTime() || 0;
        const timeB = parseDate(b.last_message_at)?.getTime() || 0;
        return timeB - timeA;
      }),
    [chats]
  );

  const filteredChats = useMemo(() => {
    const searchText = debouncedSearch.trim().toLowerCase();
    if (!searchText) return sortedChats;

    return sortedChats.filter(
      (chat) =>
        getUserName(chat).toLowerCase().includes(searchText) ||
        getUserEmail(chat).toLowerCase().includes(searchText) ||
        String(chat.last_message || "").toLowerCase().includes(searchText)
    );
  }, [sortedChats, debouncedSearch]);

  const totalUnread = useMemo(
    () =>
      chats.reduce(
        (sum, chat) => sum + Number(chat.admin_unread_count || 0),
        0
      ),
    [chats]
  );

  if (!hasToken) {
    return (
      <div className="page ca-sup-page">
        <div className="ca-panel ca-empty-state">
          <h4>Admin Login Required</h4>
          <p>Sign in with your administrator credentials to view support tickets.</p>
          <div style={{ marginTop: 16 }}>
            <button
              type="button"
              className="btn-primary"
              onClick={() => logoutAdmin(navigate)}
            >
              Go to Login
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page ca-sup-page">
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
          <h2 className="page-title">Support Desk</h2>
          <p className="page-subtitle">
            Manage player support conversations and resolve account, deposit, or match queries.
          </p>
        </div>

        <div className="page-header-actions">
          <span
            className={`ca-badge ${
              connected && isOnline ? "ca-badge--success" : "ca-badge--warning"
            }`}
          >
            {connected && isOnline ? "Connected" : "Reconnecting"}
          </span>

          <button
            type="button"
            className="btn-refresh"
            onClick={() => loadChats("manual")}
            disabled={refreshing || !isOnline}
          >
            <IconRefresh size={15} />
            <span>{refreshing ? "Refreshing..." : "Refresh Chats"}</span>
          </button>
        </div>
      </div>

      <div className="stat-grid">
        <CardStat
          label="Total Threads"
          value={chats.length}
          subtitle="Active player conversations"
          accent="crimson"
          icon={IconChat}
        />
        <CardStat
          label="Unread Messages"
          value={totalUnread}
          subtitle="Awaiting admin reply"
          accent={totalUnread > 0 ? "amber" : "green"}
          icon={IconAlert}
        />
        <CardStat
          label="Filtered Inbox"
          value={filteredChats.length}
          subtitle={activeChat ? `Open: ${getUserName(activeChat)}` : "Select a thread"}
          accent="green"
          icon={IconUsers}
        />
      </div>

      {loading ? (
        <div className="ca-panel">
          <div className="ca-skeleton ca-skeleton-row" />
          <div className="ca-skeleton ca-skeleton-row" />
          <div className="ca-skeleton ca-skeleton-row" />
        </div>
      ) : (
        <div className={`ca-sup-layout ${activeChat ? "has-active" : ""}`}>
          <aside className="ca-sup-sidebar">
            <div className="ca-sup-sidebar-head">
              <h3>Inbox ({chats.length})</h3>
              <div className="ca-search-box" style={{ maxWidth: "none" }}>
                <span className="ca-search-icon">
                  <IconSearch size={15} />
                </span>
                <input
                  type="text"
                  className="ca-search-input"
                  placeholder="Search player, email, message..."
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  aria-label="Search conversations"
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
            </div>

            <div className="ca-sup-list">
              {filteredChats.length === 0 ? (
                <div className="ca-empty-state">
                  <h4>No Conversations</h4>
                  <p>
                    {search
                      ? "No matching support threads found."
                      : "Player support chats will appear here."}
                  </p>
                </div>
              ) : (
                filteredChats.map((chat) => {
                  const userName = getUserName(chat);
                  const unread = Number(chat.admin_unread_count) || 0;
                  const isActive =
                    String(activeChat?.id) === String(chat.id);

                  return (
                    <button
                      type="button"
                      key={chat.id}
                      className={`ca-sup-thread ${isActive ? "active" : ""} ${
                        unread > 0 ? "unread" : ""
                      }`}
                      onClick={() => selectChat(chat)}
                    >
                      <UserAvatar chat={chat} name={userName} />
                      <div className="ca-sup-thread-body">
                        <div className="ca-sup-thread-top">
                          <strong>{userName}</strong>
                          <span className="tabular-nums">
                            {formatListTime(chat.last_message_at)}
                          </span>
                        </div>
                        <div className="ca-sup-thread-bottom">
                          <p>{chat.last_message || "No messages yet"}</p>
                          {unread > 0 && (
                            <span className="ca-sup-unread tabular-nums">
                              {unread > 99 ? "99+" : unread}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          <section className="ca-sup-window">
            {!activeChat ? (
              <div className="ca-empty-state ca-sup-placeholder">
                <h4>Select a Conversation</h4>
                <p>
                  Choose a player from the inbox to inspect attachment images and send a reply.
                </p>
              </div>
            ) : (
              <>
                <div className="ca-sup-chat-head">
                  <div className="ca-sup-chat-user">
                    <button
                      type="button"
                      className="btn-secondary ca-sup-back-btn"
                      onClick={closeChat}
                      aria-label="Back to conversations"
                    >
                      Back
                    </button>
                    <UserAvatar
                      chat={activeChat}
                      name={getUserName(activeChat)}
                    />
                    <div>
                      <h3>{getUserName(activeChat)}</h3>
                      <p>
                        {getUserEmail(activeChat) || "Player Support Ticket"}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="ca-sup-messages">
                  {messagesLoading ? (
                    <div className="ca-panel" style={{ border: "none" }}>
                      <div className="ca-skeleton ca-skeleton-row" />
                      <div className="ca-skeleton ca-skeleton-row" />
                    </div>
                  ) : messages.length === 0 ? (
                    <div className="ca-empty-state">
                      <h4>Start Conversation</h4>
                      <p>No messages in this thread yet.</p>
                    </div>
                  ) : (
                    messages.map((item, index) => {
                      const isAdmin = item.sender_type === "admin";
                      const currentDate = parseDate(item.created_at);
                      const previousDate = parseDate(
                        messages[index - 1]?.created_at
                      );

                      const showDay =
                        currentDate &&
                        (!previousDate ||
                          !isSameDay(currentDate, previousDate));

                      const safeAttachmentUrl = isSafeImageUrl(item.image_url)
                        ? item.image_url
                        : "";

                      return (
                        <div key={item.id}>
                          {showDay && (
                            <div className="ca-sup-day-divider">
                              <span>{formatDay(item.created_at)}</span>
                            </div>
                          )}

                          <div
                            className={`ca-sup-msg-row ${
                              isAdmin ? "admin" : "player"
                            }`}
                          >
                            <div className="ca-sup-msg-card">
                              <div className="ca-sup-msg-sender">
                                {isAdmin
                                  ? "Crimson Arena Admin"
                                  : getUserName(activeChat)}
                              </div>

                              <div className="ca-sup-msg-bubble">
                                {safeAttachmentUrl && (
                                  <a
                                    href={safeAttachmentUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                  >
                                    <img
                                      src={safeAttachmentUrl}
                                      alt="Player attachment"
                                      referrerPolicy="no-referrer"
                                      className="ca-sup-msg-img"
                                    />
                                  </a>
                                )}
                                {item.message && <p>{item.message}</p>}
                              </div>

                              <div className="ca-sup-msg-time tabular-nums">
                                {formatTime(item.created_at)}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>

                <form className="ca-sup-composer" onSubmit={sendMessage}>
                  <input
                    ref={inputRef}
                    type="text"
                    className="ca-input"
                    value={message}
                    onChange={(event) => setMessage(event.target.value)}
                    placeholder={
                      isOnline
                        ? "Type your reply to the player..."
                        : "Offline — reconnect to send replies"
                    }
                    maxLength={MAX_MESSAGE_LENGTH}
                    disabled={sending || !isOnline}
                    aria-label="Reply message"
                  />
                  <button
                    type="submit"
                    className="btn-primary"
                    disabled={!message.trim() || sending || !isOnline}
                  >
                    {sending ? "Sending..." : "Send"}
                  </button>
                </form>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
};

export default AdminSupport;