import { config } from "./config.js";

type Email = { to: string; subject: string; text: string };

// Outside production, emails are kept here instead of sent, so tests can read them.
const devOutbox: Email[] = [];
const FOOTER = "TMU Swap is not affiliated with TMU. We never ask for your TMU password.";

async function sendEmail(email: Email): Promise<void> {
  if (!config.isProduction) {
    devOutbox.push(email);
    if (process.env.NODE_ENV !== "test") {
      console.log(`[email] To ${email.to}: ${email.subject}`);
    }
    return;
  }

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error("RESEND_API_KEY is not set");
  await sendWithResend({ apiKey, from: config.emailFrom, ...email });
}

export async function sendLoginCode(email: string, code: string): Promise<void> {
  await sendEmail({
    to: email,
    subject: `${code} is your TMU Swap code`,
    text: [
      `Your TMU Swap login code is ${code}.`,
      "",
      "It expires in 10 minutes. If you didn't ask for it, you can ignore this email.",
      "",
      FOOTER,
    ].join("\n"),
  });
}

export async function sendMatchFound(email: string, courseCode: string, matchUrl: string): Promise<void> {
  await sendEmail({
    to: email,
    subject: `You have a swap match for ${courseCode}`,
    text: [
      `Good news: we found a swap for your ${courseCode} request.`,
      "",
      `Open it and accept within 24 hours, or the match expires: ${matchUrl}`,
      "",
      FOOTER,
    ].join("\n"),
  });
}

export async function sendOfferReceived(email: string, courseCode: string, url: string): Promise<void> {
  await sendEmail({
    to: email,
    subject: `Someone offered you a swap for ${courseCode}`,
    text: [
      `Another student saw your ${courseCode} request on the Board and offered you a swap.`,
      "",
      `Accept or decline it on your requests page: ${url}`,
      "",
      FOOTER,
    ].join("\n"),
  });
}

export async function sendOfferAccepted(email: string, courseCode: string, matchUrl: string): Promise<void> {
  await sendEmail({
    to: email,
    subject: `Your ${courseCode} swap offer was accepted`,
    text: [
      `Good news: your swap offer for ${courseCode} was accepted, so you're matched.`,
      "",
      `The chat is open. Plan the swap and start the countdown together: ${matchUrl}`,
      "",
      FOOTER,
    ].join("\n"),
  });
}

export async function sendMatchReady(email: string, courseCode: string, matchUrl: string): Promise<void> {
  await sendEmail({
    to: email,
    subject: `Everyone accepted your ${courseCode} swap`,
    text: [
      `Everyone has accepted your ${courseCode} swap, so the chat is open now.`,
      "",
      `Open the chat to pick a time and start the countdown together: ${matchUrl}`,
      "",
      FOOTER,
    ].join("\n"),
  });
}

export async function sendNewChatMessage(
  email: string,
  courseCode: string,
  senderName: string,
  body: string,
  matchUrl: string,
): Promise<void> {
  const preview = body.length > 160 ? `${body.slice(0, 159)}…` : body;
  await sendEmail({
    to: email,
    subject: `New message about your ${courseCode} swap`,
    text: [
      `${senderName} sent you a message about your ${courseCode} swap:`,
      "",
      `"${preview}"`,
      "",
      `Reply and plan your swap here: ${matchUrl}`,
      "",
      FOOTER,
    ].join("\n"),
  });
}

export async function sendCountdownReady(
  email: string,
  courseCode: string,
  senderName: string,
  matchUrl: string,
): Promise<void> {
  await sendEmail({
    to: email,
    subject: `${senderName} is ready to swap ${courseCode} now`,
    text: [
      `${senderName} just pressed Start countdown for your ${courseCode} swap and is waiting for you.`,
      "",
      `Jump in and press Start so the countdown begins for everyone at once: ${matchUrl}`,
      "",
      FOOTER,
    ].join("\n"),
  });
}

// Something for the admin to review: a report, or a chat that mentions money.
export async function sendAdminAlert(subject: string, text: string): Promise<void> {
  await sendEmail({ to: config.adminEmail, subject: `[TMU Swap admin] ${subject}`, text });
}

// The newest login code sent to an address (dev and tests only).
export function lastCodeSentTo(email: string): string | undefined {
  const last = devOutbox.findLast((e) => e.to === email && e.subject.endsWith("is your TMU Swap code"));
  return last?.subject.slice(0, 6);
}

// Every email sent to an address so far (dev and tests only).
export function emailsSentTo(email: string): Email[] {
  return devOutbox.filter((e) => e.to === email);
}

type ResendOptions = Email & { apiKey: string; from: string };

// Calls Resend's HTTP API (https://resend.com/docs/api-reference/emails/send-email).
// fetchFn is swappable so tests can check the request without sending a real email.
export async function sendWithResend(
  { apiKey, from, to, subject, text }: ResendOptions,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  const res = await fetchFn("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to, subject, text }),
  });
  if (!res.ok) {
    throw new Error(`Resend returned ${res.status}: ${await res.text()}`);
  }
}
