import { useState } from "react";
import { useNavigate } from "react-router";
import { api, ApiError, type ReceivedOffer, type SentOffer } from "./api";
import { KIND_LABELS } from "./sections";

// Offers other students made on your requests from the Board. Accepting matches you right away.
export function ReceivedOffers({ offers, onChange }: { offers: ReceivedOffer[]; onChange: () => void }) {
  if (offers.length === 0) return null;
  return (
    <>
      <h3>Offers for you</h3>
      <div className="cards">
        {offers.map((o) => (
          <ReceivedOfferCard key={o.id} offer={o} onChange={onChange} />
        ))}
      </div>
    </>
  );
}

function ReceivedOfferCard({ offer: o, onChange }: { offer: ReceivedOffer; onChange: () => void }) {
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function answer(action: "accept" | "decline") {
    setError("");
    setBusy(true);
    try {
      const result = await api<{ matchId?: string }>(`/offers/${o.id}/${action}`, { method: "POST" });
      if (result.matchId) navigate(`/matches/${result.matchId}`);
      else onChange();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Something went wrong. Try again.");
      onChange();
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="card">
      <div className="card-head">
        <strong>{o.courseCode}</strong>
        <span className="badge badge-open">Offer</span>
      </div>
      <p>
        A student offers {KIND_LABELS[o.kind].toLowerCase()} <strong className="section-pill">{o.theirSection}</strong>{" "}
        for your <strong className="section-pill section-pill-want">{o.yourSection}</strong>.
      </p>
      <p className="hint">Accept and you're matched straight away, with the chat open. Declining keeps your request open.</p>
      {error && <p className="error">{error}</p>}
      <div className="card-actions">
        <button className="small" disabled={busy} onClick={() => answer("accept")}>
          Accept
        </button>
        <button className="secondary small" disabled={busy} onClick={() => answer("decline")}>
          Decline
        </button>
      </div>
    </article>
  );
}

const STATUS_TEXT: Record<SentOffer["status"], string> = {
  pending: "Pending",
  accepted: "Accepted",
  declined: "Declined",
  withdrawn: "Withdrawn",
};

const STATUS_BADGE: Record<SentOffer["status"], string> = {
  pending: "badge-pending",
  accepted: "badge-completed",
  declined: "badge-cancelled",
  withdrawn: "badge-cancelled",
};

// Offers you made from the Board, so you know where each one stands.
export function SentOffers({ offers, onChange }: { offers: SentOffer[]; onChange: () => void }) {
  const [error, setError] = useState("");

  async function withdraw(id: string) {
    setError("");
    try {
      await api(`/offers/${id}/withdraw`, { method: "POST" });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Something went wrong. Try again.");
    }
    onChange();
  }

  if (offers.length === 0) return null;
  return (
    <>
      <h3>Offers you've sent</h3>
      {error && <p className="error">{error}</p>}
      <div className="cards">
        {offers.map((o) => {
          const waiting = o.status === "pending" && o.requestOpen;
          const unavailable = o.status === "pending" && !o.requestOpen;
          return (
            <article key={o.id} className="card">
              <div className="card-head">
                <strong>{o.courseCode}</strong>
                <span className={`badge ${unavailable ? "badge-cancelled" : STATUS_BADGE[o.status]}`}>
                  {unavailable ? "Unavailable" : STATUS_TEXT[o.status]}
                </span>
              </div>
              <div className="swap-row">
                <span className="kind-tag">{KIND_LABELS[o.kind]}</span>
                <span className="swap-label">Your</span>
                <span className="section-pill">{o.yourSection}</span>
                <span className="swap-arrow" aria-hidden="true">→</span>
                <span className="swap-label">Their</span>
                <span className="section-pill section-pill-want">{o.theirSection}</span>
              </div>
              {waiting && (
                <div className="card-actions">
                  <button className="secondary danger small" onClick={() => withdraw(o.id)}>
                    Withdraw offer
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </>
  );
}
