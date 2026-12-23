import { useCallback, useEffect, useState } from "react";
import { BrowserRouter, Link, NavLink, Route, Routes, useLocation } from "react-router";
import { api, ApiError, type User } from "./api";
import { LoginForm } from "./LoginForm";
import { DisplayNameForm } from "./DisplayNameForm";
import { MyRequests } from "./MyRequests";
import { NewRequest } from "./NewRequest";
import { Board } from "./Board";
import { Chats } from "./Chats";
import { MatchPage } from "./MatchPage";
import { Account } from "./Account";
import { Rules } from "./Rules";
import { Stats } from "./Stats";
import { Feedback } from "./Feedback";
import { disconnectSocket, getSocket } from "./socket";
import { ensureNotificationPermission, notifyBrowser, playPing } from "./notify";

type Auth =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "loggedOut" }
  | { status: "loggedIn"; user: User };

export function App() {
  const [auth, setAuth] = useState<Auth>({ status: "loading" });
  const [newMatchId, setNewMatchId] = useState<string | null>(null);
  const [unreadChats, setUnreadChats] = useState(0);
  const [connection, setConnection] = useState<"connecting" | "online" | "offline">("connecting");
  const ready = auth.status === "loggedIn" && Boolean(auth.user.displayName);
  const dismissNewMatch = useCallback(() => setNewMatchId(null), []);

  const refreshUnread = useCallback(() => {
    api<{ totalUnread: number }>("/matches/chats")
      .then(({ totalUnread }) => setUnreadChats(totalUnread))
      .catch(() => {});
  }, []);

  // Show unread count in the browser tab title so background tabs stand out.
  useEffect(() => {
    document.title = unreadChats > 0 ? `(${unreadChats}) TMU Swap` : "TMU Swap";
  }, [unreadChats]);

  // Ask for browser notification permission automatically on the first click once logged in.
  useEffect(() => {
    if (!ready) return;
    const onFirstClick = () => ensureNotificationPermission();
    window.addEventListener("click", onFirstClick, { once: true });
    return () => window.removeEventListener("click", onFirstClick);
  }, [ready]);

  const myUserId = auth.status === "loggedIn" ? auth.user.id : null;

  // Once logged in, open the live connection: watch for new matches and chat messages on any page,
  // and track when the connection drops (Wi-Fi, phone sleeping, server restarting).
  useEffect(() => {
    if (!ready || !myUserId) return;
    refreshUnread();
    const socket = getSocket();
    const onNewMatch = (event: { matchId: string }) => {
      setNewMatchId(event.matchId);
      refreshUnread();
      playPing("ready");
      notifyBrowser("New swap match!", "Open TMU Swap to review and accept your match.", `/matches/${event.matchId}`);
    };
    const onChatMessage = (message: { matchId: string; senderId: string; senderName: string | null; body: string }) => {
      refreshUnread();
      if (message.senderId === myUserId) return;
      const viewingThisMatch = window.location.pathname === `/matches/${message.matchId}`;
      if (document.hidden || !viewingThisMatch) {
        playPing("message");
      }
      notifyBrowser(
        `${message.senderName ?? "Swap partner"} sent a message`,
        message.body,
        `/matches/${message.matchId}`,
      );
    };
    const onConnect = () => {
      setConnection("online");
      refreshUnread();
    };
    const onDisconnect = () => setConnection("offline");
    socket.on("match:new", onNewMatch);
    socket.on("match:updated", refreshUnread);
    socket.on("chat:message", onChatMessage);
    socket.on("chat:read", refreshUnread);
    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("connect_error", onDisconnect);
    return () => {
      socket.off("match:new", onNewMatch);
      socket.off("match:updated", refreshUnread);
      socket.off("chat:message", onChatMessage);
      socket.off("chat:read", refreshUnread);
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("connect_error", onDisconnect);
    };
  }, [ready, myUserId, refreshUnread]);

  // Ask the API who we are. A 401 just means "not logged in".
  function loadSession() {
    api<{ user: User }>("/auth/me")
      .then(({ user }) => setAuth({ status: "loggedIn", user }))
      .catch((e) => {
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
          setAuth({ status: "loggedOut" });
        } else {
          setAuth({ status: "error", message: e instanceof Error ? e.message : String(e) });
        }
      });
  }

  // Runs once on page load. State already starts as "loading".
  useEffect(loadSession, []);

  function retry() {
    setAuth({ status: "loading" });
    loadSession();
  }

  function signedOut() {
    disconnectSocket();
    setConnection("connecting");
    setNewMatchId(null);
    setUnreadChats(0);
    setAuth({ status: "loggedOut" });
  }

  async function logout() {
    await api("/auth/logout", { method: "POST" }).catch(() => {});
    signedOut();
  }

  const loggedIn = (user: User) => setAuth({ status: "loggedIn", user });

  return (
    <BrowserRouter>
      <header>
        <div className="header-inner">
          <h1>
            <Link to="/" className="brand">
              TMU Swap
            </Link>
          </h1>
          {ready && (
            <nav>
              <NavLink to="/" end>
                My requests
              </NavLink>
              <NavLink to="/board">Board</NavLink>
              <NavLink to="/chats" className="nav-chats">
                Chats
                {unreadChats > 0 && (
                  <span className="nav-badge" aria-label={`${unreadChats} unread messages`}>
                    {unreadChats > 99 ? "99+" : unreadChats}
                  </span>
                )}
              </NavLink>
              <NavLink to="/account">Account</NavLink>
              {auth.status === "loggedIn" && auth.user.isAdmin && <NavLink to="/admin">Stats</NavLink>}
              <NavLink to="/new" className="nav-cta">
                New request
              </NavLink>
            </nav>
          )}
        </div>
      </header>

      {ready && connection === "offline" && (
        <div className="banner warning" role="status">
          Reconnecting… Live updates are paused until you're back online.
        </div>
      )}
      {ready && newMatchId && <NewMatchBanner matchId={newMatchId} onDismiss={dismissNewMatch} />}

      <main className="wide">
        {auth.status === "loggedIn" && auth.user.displayName ? (
          <Routes>
            <Route path="/" element={<MyRequests />} />
            <Route path="/board" element={<Board />} />
            <Route path="/chats" element={<Chats myUserId={auth.user.id} />} />
            <Route path="/new" element={<NewRequest />} />
            <Route path="/matches/:id" element={<MatchPage user={auth.user} />} />
            <Route
              path="/account"
              element={<Account user={auth.user} onUpdated={loggedIn} onLogout={logout} onDeleted={signedOut} />}
            />
            <Route path="/rules" element={<Rules />} />
            {auth.user.isAdmin && <Route path="/admin" element={<Stats />} />}
            <Route path="/feedback" element={<Feedback loggedIn />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        ) : (
          <Routes>
            <Route path="/rules" element={<Rules />} />
            {/* Logged in but no display name yet still counts: they may be stuck on that step. */}
            {auth.status !== "loading" && (
              <Route path="/feedback" element={<Feedback loggedIn={auth.status === "loggedIn"} />} />
            )}
            <Route
              path="*"
              element={
                <>
                  {auth.status === "loading" && <p className="hint">Loading…</p>}
                  {auth.status === "error" && (
                    <>
                      <p className="error">{auth.message}</p>
                      <button onClick={retry}>Try again</button>
                    </>
                  )}
                  {auth.status === "loggedOut" && <LoginForm onLoggedIn={loggedIn} />}
                  {auth.status === "loggedIn" && <DisplayNameForm onSaved={loggedIn} />}
                </>
              }
            />
          </Routes>
        )}
      </main>

      <Footer />
    </BrowserRouter>
  );
}

function Footer() {
  const { pathname } = useLocation();
  return (
    <footer>
      <Link to="/rules">Rules</Link> · <Link to="/feedback" state={{ from: pathname }}>Feedback</Link> · Not
      affiliated with TMU.
    </footer>
  );
}

// "You have a new swap match!", until you open that match (from here or anywhere else) or close it.
function NewMatchBanner({ matchId, onDismiss }: { matchId: string; onDismiss: () => void }) {
  const { pathname } = useLocation();
  const viewing = pathname === `/matches/${matchId}`;

  useEffect(() => {
    if (viewing) onDismiss();
  }, [viewing, onDismiss]);

  if (viewing) return null;
  return (
    <div className="banner" role="status">
      <span>
        You have a new swap match! <Link to={`/matches/${matchId}`}>View it</Link>
      </span>
      <button className="link dismiss" aria-label="Dismiss" onClick={onDismiss}>
        ×
      </button>
    </div>
  );
}

function NotFound() {
  return (
    <section>
      <h2>Page not found</h2>
      <p>
        That page doesn't exist. <Link to="/">Back to my requests</Link>
      </p>
    </section>
  );
}
