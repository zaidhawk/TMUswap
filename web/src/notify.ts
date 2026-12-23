// Plays a soft chime using Web Audio so background tabs can alert students without audio files.
let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) audioCtx = new Ctor();
  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function playPing(kind: "message" | "ready" | "go") {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes =
      kind === "message"
        ? [{ freq: 660, start: 0, dur: 0.14 }]
        : kind === "ready"
          ? [
              { freq: 587.33, start: 0, dur: 0.12 },
              { freq: 880, start: 0.12, dur: 0.18 },
            ]
          : [
              { freq: 783.99, start: 0, dur: 0.11 },
              { freq: 1046.5, start: 0.11, dur: 0.24 },
            ];

    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(n.freq, now + n.start);
      gain.gain.setValueAtTime(0.0001, now + n.start);
      gain.gain.exponentialRampToValueAtTime(0.08, now + n.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.02);
    }
  } catch {
    // Ignore audio errors when the browser blocks autoplay before user interaction.
  }
}

export function notificationPermission(): NotificationPermission | "unsupported" {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return Notification.permission;
}

export async function requestNotificationPermission(): Promise<NotificationPermission | "unsupported"> {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

let askedPermission = false;

// Automatically asks the browser for notification permission once on the first user click.
export function ensureNotificationPermission() {
  if (askedPermission || notificationPermission() !== "default") return;
  askedPermission = true;
  void requestNotificationPermission();
}

// Shows a desktop alert when the tab is in the background and permission was granted.
export function notifyBrowser(title: string, body: string, path?: string) {
  if (typeof document === "undefined" || !document.hidden) return;
  if (notificationPermission() !== "granted") return;
  try {
    const n = new Notification(title, { body });
    n.onclick = () => {
      window.focus();
      if (path && window.location.pathname !== path) {
        window.location.href = path;
      }
      n.close();
    };
  } catch {
    // Ignore browser notification errors in restricted contexts.
  }
}
