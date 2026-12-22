import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { api, ApiError, type ChatThread } from "./api";
import { KIND_LABELS } from "./sections";
import { getSocket } from "./socket";

function shortTime(iso: string) {
  const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

const STATUS_BADGE: Record<ChatThread["status"], { label: string; cls: string }> = {
  accepted: { label: "Active", cls: "badge-open" },
  counting_down: { label: "Swapping", cls: "badge-pending" },
  completed: { label: "Completed", cls: "badge-completed" },
  failed: { label: "Ended", cls: "badge-cancelled" },
};

// Lists every match conversation for the logged in student, newest message first.
export function Chats({ myUserId }: { myUserId: string }) {
  const [chats, setChats] = useState<ChatThread[] | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    api<{ chats: ChatThread[]; totalUnread: number }>("/matches/chats")
      .then(({ chats }) => {
        setChats(chats);
        setError("");
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : "Couldn't load your chats."));
  }, []);

  useEffect(() => {
    load();
    const socket = getSocket();
    const events = ["chat:message", "chat:read", "match:updated", "connect"];
    for (const event of events) socket.on(event, load);
    return () => {
      for (const event of events) socket.off(event, load);
    };
  }, [load]);

  if (error && !chats) return <p className="error">{error}</p>;
  if (!chats) return <p className="hint">Loading…</p>;

  return (
    <section>
      <h2>Chats</h2>
      {chats.length === 0 ? (
        <div className="card chat-empty">
          <p>No chats yet.</p>
          <p className="hint">
            Once everyone accepts a match, your conversation will show up here. Check{" "}
            <Link to="/">My requests</Link> or browse the <Link to="/board">Board</Link>.
          </p>
        </div>
      ) : (
        <div className="chat-list">
          {chats.map((c) => {
            const title = c.otherNames.length > 0 ? c.otherNames.join(", ") : "Student";
            const initial = title.trim().charAt(0).toUpperCase() || "?";
            const badge = STATUS_BADGE[c.status];
            const when = c.lastMessage?.createdAt ?? c.createdAt;
            const preview = c.lastMessage
              ? `${c.lastMessage.senderId === myUserId ? "You" : (c.lastMessage.senderName ?? "Student")}: ${c.lastMessage.body}`
              : "No messages yet. Say hi and pick a time to swap.";

            return (
              <Link
                key={c.matchId}
                to={`/matches/${c.matchId}`}
                className={`chat-item${c.unreadCount > 0 ? " unread" : ""}`}
              >
                <div className="chat-avatar" aria-hidden="true">
                  {initial}
                </div>
                <div className="chat-item-body">
                  <div className="chat-item-top">
                    <strong className="chat-item-name">{title}</strong>
                    <span className="chat-item-course">
                      {c.courseCode} · {KIND_LABELS[c.kind]} {c.gives} → {c.gets}
                    </span>
                    <span className="chat-item-time">{shortTime(when)}</span>
                  </div>
                  <div className="chat-item-bottom">
                    <p className={`chat-item-preview${c.lastMessage ? "" : " empty"}`}>{preview}</p>
                    <div className="chat-item-meta">
                      <span className={`badge ${badge.cls}`}>{badge.label}</span>
                      {c.unreadCount > 0 && (
                        <span className="unread-pill" aria-label={`${c.unreadCount} unread`}>
                          {c.unreadCount > 99 ? "99+" : c.unreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </section>
  );
}

// Sidebar shown beside a match so students can jump straight between active chats.
export function ChatSidebar({ activeMatchId, myUserId }: { activeMatchId: string; myUserId: string }) {
  const [chats, setChats] = useState<ChatThread[]>([]);

  const load = useCallback(() => {
    api<{ chats: ChatThread[]; totalUnread: number }>("/matches/chats")
      .then(({ chats }) => setChats(chats))
      .catch(() => {});
  }, []);

  useEffect(() => {
    load();
    const socket = getSocket();
    const events = ["chat:message", "chat:read", "match:updated", "connect"];
    for (const event of events) socket.on(event, load);
    return () => {
      for (const event of events) socket.off(event, load);
    };
  }, [load]);

  return (
    <aside className="card chat-sidebar" aria-label="Your chats">
      <h3>Chats</h3>
      <div className="chat-sidebar-list">
        {chats.map((c) => {
          const title = c.otherNames.length > 0 ? c.otherNames.join(", ") : "Student";
          const initial = title.trim().charAt(0).toUpperCase() || "?";
          const when = c.lastMessage?.createdAt ?? c.createdAt;
          const preview = c.lastMessage
            ? `${c.lastMessage.senderId === myUserId ? "You: " : ""}${c.lastMessage.body}`
            : "No messages yet";

          return (
            <Link
              key={c.matchId}
              to={`/matches/${c.matchId}`}
              className={`chat-sidebar-item${c.matchId === activeMatchId ? " active" : ""}${c.unreadCount > 0 ? " unread" : ""}`}
            >
              <div className="chat-avatar small" aria-hidden="true">
                {initial}
              </div>
              <div className="chat-sidebar-body">
                <div className="chat-sidebar-top">
                  <strong className="chat-sidebar-name">{title}</strong>
                  <span className="chat-item-time">{shortTime(when)}</span>
                </div>
                <div className="chat-sidebar-sub">
                  <span className="chat-sidebar-course">{c.courseCode}</span>
                  <span className="chat-sidebar-preview">{preview}</span>
                  {c.unreadCount > 0 && (
                    <span className="unread-pill" aria-label={`${c.unreadCount} unread`}>
                      {c.unreadCount > 99 ? "99+" : c.unreadCount}
                    </span>
                  )}
                </div>
              </div>
            </Link>
          );
        })}
      </div>
    </aside>
  );
}
