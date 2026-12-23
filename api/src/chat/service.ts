import { and, count, desc, eq, gt, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { config } from "../config.js";
import { db } from "../db/index.js";
import { courses, matches, matchMembers, messages, sections, swapRequests, users, type User } from "../db/schema.js";
import { sendAdminAlert, sendCountdownReady, sendMatchReady, sendNewChatMessage } from "../email.js";

export const MAX_MESSAGES_PER_MINUTE = 30;
export const PAGE_SIZE = 50;
export const CHAT_EMAIL_COOLDOWN_MS = 10 * 60 * 1000;
export const COUNTDOWN_EMAIL_COOLDOWN_MS = 5 * 60 * 1000;

// Selling seats is against the rules (and TMU's), so the first chat message in a match that
// mentions money is emailed to the admin to review. It's a nudge for a human, not a block.
export const MONEY_PATTERN =
  /\$\s?\d|\d+\s?(dollars|bucks)|e-?transfer|interac|paypal|venmo|cash\s?app|\b(cash|money|pay|paid|paying|payment|sell|selling|buy|buying)\b/i;

// Chat opens once everyone has accepted, and stays readable after the swap.
const CHAT_OPEN = new Set(["accepted", "counting_down", "completed", "failed"]);

const messageBody = z
  .string({ error: "Write a message first" })
  .trim()
  .min(1, "Write a message first")
  .max(1000, "Messages can be at most 1,000 characters");

export type ChatMessage = {
  id: string;
  matchId: string;
  senderId: string;
  senderName: string | null;
  body: string;
  createdAt: Date;
};

export type ChatThread = {
  matchId: string;
  status: "accepted" | "counting_down" | "completed" | "failed";
  courseCode: string;
  courseTitle: string;
  kind: "lecture" | "lab" | "tutorial";
  gives: string;
  gets: string;
  otherNames: string[];
  createdAt: Date;
  lastMessage: {
    id: string;
    senderId: string;
    senderName: string | null;
    body: string;
    createdAt: Date;
  } | null;
  unreadCount: number;
};

export async function isMatchMember(matchId: string, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ requestId: matchMembers.requestId })
    .from(matchMembers)
    .innerJoin(swapRequests, eq(swapRequests.id, matchMembers.requestId))
    .where(and(eq(matchMembers.matchId, matchId), eq(swapRequests.userId, userId)));
  return row !== undefined;
}

export async function matchMemberUserIds(matchId: string): Promise<string[]> {
  const rows = await db
    .select({ userId: swapRequests.userId })
    .from(matchMembers)
    .innerJoin(swapRequests, eq(swapRequests.id, matchMembers.requestId))
    .where(eq(matchMembers.matchId, matchId));
  return rows.map((r) => r.userId);
}

const ACTIVE_PRESENCE_STATUSES = ["proposed", "accepted", "counting_down"] as const;

// Finds active matches this user belongs to and the other members who should hear presence updates.
export async function activePresencePeers(
  userId: string,
): Promise<{ matchIds: string[]; peerUserIds: string[] }> {
  const mine = await db
    .select({ matchId: matchMembers.matchId })
    .from(matchMembers)
    .innerJoin(swapRequests, eq(swapRequests.id, matchMembers.requestId))
    .innerJoin(matches, eq(matches.id, matchMembers.matchId))
    .where(and(eq(swapRequests.userId, userId), inArray(matches.status, [...ACTIVE_PRESENCE_STATUSES])));

  if (mine.length === 0) return { matchIds: [], peerUserIds: [] };
  const matchIds = [...new Set(mine.map((r) => r.matchId))];

  const peers = await db
    .select({ userId: swapRequests.userId })
    .from(matchMembers)
    .innerJoin(swapRequests, eq(swapRequests.id, matchMembers.requestId))
    .where(and(inArray(matchMembers.matchId, matchIds), ne(swapRequests.userId, userId)));

  return { matchIds, peerUserIds: [...new Set(peers.map((p) => p.userId))] };
}

// Marks every message in this match as read for the user.
export async function markChatRead(matchId: string, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ requestId: matchMembers.requestId })
    .from(matchMembers)
    .innerJoin(swapRequests, eq(swapRequests.id, matchMembers.requestId))
    .where(and(eq(matchMembers.matchId, matchId), eq(swapRequests.userId, userId)));
  if (!row) return false;

  await db
    .update(matchMembers)
    .set({ lastReadAt: sql`now()` })
    .where(and(eq(matchMembers.matchId, matchId), eq(matchMembers.requestId, row.requestId)));
  return true;
}

const CHAT_OPEN_LIST = ["accepted", "counting_down", "completed", "failed"] as const;
const givesSection = alias(sections, "gives_section");
const getsSection = alias(sections, "gets_section");

// Lists all open or past match chats for this user, newest activity first, with unread counts.
export async function listChats(userId: string): Promise<{ chats: ChatThread[]; totalUnread: number }> {
  const mine = await db
    .select({
      matchId: matches.id,
      status: matches.status,
      createdAt: matches.createdAt,
      lastReadAt: matchMembers.lastReadAt,
      courseCode: courses.code,
      courseTitle: courses.title,
      kind: givesSection.kind,
      gives: givesSection.label,
      gets: getsSection.label,
    })
    .from(matchMembers)
    .innerJoin(swapRequests, eq(swapRequests.id, matchMembers.requestId))
    .innerJoin(matches, eq(matches.id, matchMembers.matchId))
    .innerJoin(givesSection, eq(givesSection.id, matchMembers.givesSectionId))
    .innerJoin(getsSection, eq(getsSection.id, matchMembers.getsSectionId))
    .innerJoin(courses, eq(courses.id, givesSection.courseId))
    .where(and(eq(swapRequests.userId, userId), inArray(matches.status, [...CHAT_OPEN_LIST])));

  if (mine.length === 0) return { chats: [], totalUnread: 0 };

  const matchIds = mine.map((m) => m.matchId);

  const otherRows = await db
    .select({
      matchId: matchMembers.matchId,
      userId: swapRequests.userId,
      displayName: users.displayName,
    })
    .from(matchMembers)
    .innerJoin(swapRequests, eq(swapRequests.id, matchMembers.requestId))
    .innerJoin(users, eq(users.id, swapRequests.userId))
    .where(and(inArray(matchMembers.matchId, matchIds), ne(swapRequests.userId, userId)));

  const otherNamesByMatch = new Map<string, string[]>();
  for (const row of otherRows) {
    const list = otherNamesByMatch.get(row.matchId) ?? [];
    list.push(row.displayName ?? "A student");
    otherNamesByMatch.set(row.matchId, list);
  }

  // Load messages across these matches newest first to find the latest message and unread count.
  const msgRows = await db
    .select({
      id: messages.id,
      matchId: messages.matchId,
      senderId: messages.senderId,
      senderName: users.displayName,
      body: messages.body,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .innerJoin(users, eq(users.id, messages.senderId))
    .where(inArray(messages.matchId, matchIds))
    .orderBy(desc(messages.createdAt), desc(messages.id));

  const lastReadByMatch = new Map(mine.map((m) => [m.matchId, m.lastReadAt]));
  const lastMsgByMatch = new Map<string, ChatThread["lastMessage"]>();
  const unreadByMatch = new Map<string, number>();

  for (const msg of msgRows) {
    if (!lastMsgByMatch.has(msg.matchId)) {
      lastMsgByMatch.set(msg.matchId, {
        id: msg.id,
        senderId: msg.senderId,
        senderName: msg.senderName,
        body: msg.body,
        createdAt: msg.createdAt,
      });
    }
    if (msg.senderId !== userId) {
      const lastRead = lastReadByMatch.get(msg.matchId);
      if (!lastRead || msg.createdAt > lastRead) {
        unreadByMatch.set(msg.matchId, (unreadByMatch.get(msg.matchId) ?? 0) + 1);
      }
    }
  }

  const chats: ChatThread[] = mine.map((m) => ({
    matchId: m.matchId,
    status: m.status as ChatThread["status"],
    courseCode: m.courseCode,
    courseTitle: m.courseTitle,
    kind: m.kind,
    gives: m.gives,
    gets: m.gets,
    otherNames: otherNamesByMatch.get(m.matchId) ?? [],
    createdAt: m.createdAt,
    lastMessage: lastMsgByMatch.get(m.matchId) ?? null,
    unreadCount: unreadByMatch.get(m.matchId) ?? 0,
  }));

  chats.sort((a, b) => {
    const timeA = (a.lastMessage?.createdAt ?? a.createdAt).getTime();
    const timeB = (b.lastMessage?.createdAt ?? b.createdAt).getTime();
    return timeB - timeA;
  });

  const totalUnread = chats.reduce((sum, c) => sum + c.unreadCount, 0);
  return { chats, totalUnread };
}

type SendResult = { ok: true; message: ChatMessage } | { ok: false; status: number; error: string };

export async function sendMessage(user: User, matchId: string, rawBody: unknown): Promise<SendResult> {
  const body = messageBody.safeParse(rawBody);
  if (!body.success) return { ok: false, status: 400, error: body.error.issues[0]!.message };

  const [match] = await db.select({ status: matches.status }).from(matches).where(eq(matches.id, matchId));
  if (!match || !(await isMatchMember(matchId, user.id))) {
    return { ok: false, status: 403, error: "You're not part of this match" };
  }
  if (!CHAT_OPEN.has(match.status)) {
    return { ok: false, status: 409, error: "Chat opens once everyone has accepted the swap" };
  }

  const [recent] = await db
    .select({ n: count() })
    .from(messages)
    .where(and(eq(messages.senderId, user.id), gt(messages.createdAt, new Date(Date.now() - 60_000))));
  if ((recent?.n ?? 0) >= MAX_MESSAGES_PER_MINUTE) {
    return { ok: false, status: 429, error: "You're sending messages too fast. Wait a minute." };
  }

  const [saved] = await db
    .insert(messages)
    .values({ matchId, senderId: user.id, body: body.data })
    .returning();
  await markChatRead(matchId, user.id);
  if (MONEY_PATTERN.test(body.data)) {
    flagMoneyMention(user, matchId, saved!.id).catch((err) => console.error("Money flag failed:", err));
  }
  return {
    ok: true,
    message: { ...saved!, senderName: user.displayName },
  };
}

// Emails the admin the first time money comes up in a match's chat (later mentions in the
// same chat don't send more emails).
async function flagMoneyMention(user: User, matchId: string, messageId: string) {
  const earlier = await db
    .select({ id: messages.id, body: messages.body })
    .from(messages)
    .where(eq(messages.matchId, matchId));
  if (earlier.some((m) => m.id !== messageId && MONEY_PATTERN.test(m.body))) return;

  const recent = await loadMessages(matchId);
  await sendAdminAlert(
    `Money mentioned in a ${(await matchCourseCode(matchId)) ?? ""} chat`,
    [
      `${user.displayName} (${user.email}) mentioned money in match ${matchId}.`,
      "",
      "Recent messages:",
      ...recent.slice(-15).map((m) => `  ${m.senderName}: ${m.body}`),
    ].join("\n"),
  );
}

// The course code of a match, for admin and student emails.
export async function matchCourseCode(matchId: string): Promise<string | undefined> {
  const [row] = await db
    .select({ code: courses.code })
    .from(matchMembers)
    .innerJoin(sections, eq(sections.id, matchMembers.givesSectionId))
    .innerJoin(courses, eq(courses.id, sections.courseId))
    .where(eq(matchMembers.matchId, matchId))
    .limit(1);
  return row?.code;
}

// Atomically records a notification timestamp if the cooldown has elapsed so rapid events only send one email.
async function claimNotificationSlot(matchId: string, requestId: string, cooldownMs: number): Promise<boolean> {
  const cutoff = new Date(Date.now() - cooldownMs);
  const [claimed] = await db
    .update(matchMembers)
    .set({ lastNotifiedAt: sql`now()` })
    .where(
      and(
        eq(matchMembers.matchId, matchId),
        eq(matchMembers.requestId, requestId),
        or(isNull(matchMembers.lastNotifiedAt), lt(matchMembers.lastNotifiedAt, cutoff)),
      ),
    )
    .returning({ requestId: matchMembers.requestId });
  return claimed !== undefined;
}

// Loads the other members of a match for email pings.
async function otherMatchMembers(matchId: string, excludingUserId: string) {
  return db
    .select({
      requestId: matchMembers.requestId,
      userId: swapRequests.userId,
      email: users.email,
      countdownPressedAt: matchMembers.countdownPressedAt,
    })
    .from(matchMembers)
    .innerJoin(swapRequests, eq(swapRequests.id, matchMembers.requestId))
    .innerJoin(users, eq(users.id, swapRequests.userId))
    .where(and(eq(matchMembers.matchId, matchId), ne(swapRequests.userId, excludingUserId)));
}

// Emails members who accepted earlier so they know everyone is in and chat is open.
export async function notifyMatchReady(matchId: string, acceptedByUserId: string): Promise<void> {
  const [others, courseCode] = await Promise.all([
    otherMatchMembers(matchId, acceptedByUserId),
    matchCourseCode(matchId),
  ]);
  const url = `${config.webOrigin}/matches/${matchId}`;
  const label = courseCode ?? "course";
  for (const member of others) {
    sendMatchReady(member.email, label, url).catch((err) => console.error("Match ready email failed:", err));
  }
}

// Emails match members who are not currently viewing this chat, at most once per cooldown window.
export async function notifyChatMessage(
  matchId: string,
  sender: User,
  body: string,
  isViewing: (userId: string) => boolean,
): Promise<void> {
  const [others, courseCode] = await Promise.all([otherMatchMembers(matchId, sender.id), matchCourseCode(matchId)]);
  const url = `${config.webOrigin}/matches/${matchId}`;
  const label = courseCode ?? "course";
  const senderName = sender.displayName ?? "Your swap partner";

  for (const member of others) {
    if (isViewing(member.userId)) continue;
    const claimed = await claimNotificationSlot(matchId, member.requestId, CHAT_EMAIL_COOLDOWN_MS);
    if (!claimed) continue;
    sendNewChatMessage(member.email, label, senderName, body, url).catch((err) =>
      console.error("Chat message email failed:", err),
    );
  }
}

// Emails match members who have not pressed Start yet and are not viewing the match page.
export async function notifyCountdownReady(
  matchId: string,
  sender: User,
  isViewing: (userId: string) => boolean,
): Promise<void> {
  const [others, courseCode] = await Promise.all([otherMatchMembers(matchId, sender.id), matchCourseCode(matchId)]);
  const url = `${config.webOrigin}/matches/${matchId}`;
  const label = courseCode ?? "course";
  const senderName = sender.displayName ?? "Your swap partner";

  for (const member of others) {
    if (member.countdownPressedAt !== null) continue;
    if (isViewing(member.userId)) continue;
    const claimed = await claimNotificationSlot(matchId, member.requestId, COUNTDOWN_EMAIL_COOLDOWN_MS);
    if (!claimed) continue;
    sendCountdownReady(member.email, label, senderName, url).catch((err) =>
      console.error("Countdown ready email failed:", err),
    );
  }
}

// One page of chat history, oldest first. Pass the id of the oldest message you already have
// as `before` to load the 50 messages before it.
export async function loadMessages(matchId: string, before?: string): Promise<ChatMessage[]> {
  let cursor: { createdAt: Date; id: string } | undefined;
  if (before) {
    [cursor] = await db
      .select({ createdAt: messages.createdAt, id: messages.id })
      .from(messages)
      .where(and(eq(messages.id, before), eq(messages.matchId, matchId)));
    if (!cursor) return [];
  }

  const rows = await db
    .select({
      id: messages.id,
      matchId: messages.matchId,
      senderId: messages.senderId,
      senderName: users.displayName,
      body: messages.body,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .innerJoin(users, eq(users.id, messages.senderId))
    .where(
      and(
        eq(messages.matchId, matchId),
        cursor
          ? or(
              lt(messages.createdAt, cursor.createdAt),
              and(eq(messages.createdAt, cursor.createdAt), lt(messages.id, cursor.id)),
            )
          : undefined,
      ),
    )
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(PAGE_SIZE);

  return rows.reverse();
}
