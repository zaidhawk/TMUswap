import { useRef, useState, type FormEvent } from "react";
import { api, ApiError, type User } from "./api";

type Props = { onLoggedIn: (user: User) => void };

const CODE_LENGTH = 6;
const MIN_VERIFY_MS = 450;
const VERIFIED_PAUSE_MS = 350;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Two steps: enter your TMU email, then the 6-digit code we emailed.
export function LoginForm({ onLoggedIn }: Props) {
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [verified, setVerified] = useState(false);
  const [focused, setFocused] = useState(false);
  const [shakeKey, setShakeKey] = useState(0);
  const submitting = useRef(false);

  async function run(action: () => Promise<void>) {
    if (submitting.current) return;
    submitting.current = true;
    setError("");
    setBusy(true);
    try {
      await action();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Something went wrong. Try again.");
      setShakeKey((k) => k + 1);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  function requestCode(e: FormEvent) {
    e.preventDefault();
    run(async () => {
      await api("/auth/request-code", { method: "POST", body: { email } });
      setCode("");
      setVerified(false);
      setStep("code");
    });
  }

  function submitCode(value: string) {
    run(async () => {
      const [{ user }] = await Promise.all([
        api<{ user: User }>("/auth/verify", {
          method: "POST",
          body: { email, code: value },
        }),
        sleep(MIN_VERIFY_MS),
      ]);
      setVerified(true);
      await sleep(VERIFIED_PAUSE_MS);
      onLoggedIn(user);
    });
  }

  function verify(e: FormEvent) {
    e.preventDefault();
    if (code.length === CODE_LENGTH) submitCode(code);
  }

  function handleCodeChange(raw: string) {
    if (busy || verified) return;
    const digits = raw.replace(/\D/g, "").slice(0, CODE_LENGTH);
    setCode(digits);
    if (error) setError("");
    if (digits.length === CODE_LENGTH && digits !== code) {
      submitCode(digits);
    }
  }

  if (step === "email") {
    return (
      <form onSubmit={requestCode}>
        <h2>Log in</h2>
        <label>
          TMU email
          <input
            type="email"
            autoComplete="email"
            placeholder="you@torontomu.ca"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </label>
        {error && <p className="error">{error}</p>}
        <button disabled={busy}>{busy ? "Sending…" : "Email me a code"}</button>
        <p className="hint">We never ask for your TMU password.</p>
      </form>
    );
  }

  const activeIndex = Math.min(code.length, CODE_LENGTH - 1);

  return (
    <form className="otp-form" onSubmit={verify}>
      <h2>Check your email</h2>
      <p className="otp-subtitle">
        We sent a 6-digit code to <strong>{email}</strong>. It expires in 10 minutes.
      </p>

      <div
        className={`otp-wrapper${error ? " otp-error" : ""}${verified ? " otp-verified" : ""}${busy && !verified ? " otp-busy" : ""}`}
      >
        <input
          className="otp-input"
          aria-label="6-digit verification code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          placeholder="123456"
          value={code}
          onChange={(e) => handleCodeChange(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          readOnly={busy || verified}
          required
          autoFocus
        />
        <div key={shakeKey} className="otp-boxes" aria-hidden="true">
          {Array.from({ length: CODE_LENGTH }, (_, i) => {
            const digit = code[i] ?? "";
            const isActive = focused && !busy && !verified && i === activeIndex;
            return (
              <div
                key={i}
                className={`otp-box${digit ? " filled" : ""}${isActive ? " active" : ""}`}
              >
                {digit ? (
                  <span className="otp-digit">{digit}</span>
                ) : isActive ? (
                  <span className="otp-caret" />
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      {error && <p className="error otp-message">{error}</p>}

      <button
        className={`otp-submit${verified ? " verified" : ""}`}
        disabled={busy || verified || code.length !== CODE_LENGTH}
      >
        {verified ? (
          <>
            <span className="otp-check" aria-hidden="true">✓</span>
            Verified
          </>
        ) : busy ? (
          <>
            <span className="otp-spinner" aria-hidden="true" />
            Verifying…
          </>
        ) : (
          "Log in"
        )}
      </button>

      <div className="links">
        <button type="button" className="link" disabled={busy || verified} onClick={requestCode}>
          Send a new code
        </button>
        <button
          type="button"
          className="link"
          disabled={busy || verified}
          onClick={() => {
            setError("");
            setVerified(false);
            setStep("email");
          }}
        >
          Use a different email
        </button>
      </div>
    </form>
  );
}
