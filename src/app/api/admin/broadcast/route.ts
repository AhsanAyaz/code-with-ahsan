import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { requireAdminAccess, logAdminAction } from "@/lib/adminAccess/server";
import { sendEmailBatch } from "@/lib/email";
import { sendDirectMessage } from "@/lib/discord";
import { db } from "@/lib/firebaseAdmin";
import { isBroadcastGroup, BROADCAST_GROUP_LABELS } from "@/lib/admin-broadcast/groups";
import { renderBroadcastHtml } from "@/lib/admin-broadcast/renderMessage";
import { resolveGroupRecipients } from "@/lib/admin-broadcast/resolveRecipients";
import type { BroadcastRecipient } from "@/lib/admin-broadcast/groups";
import {
  DISCORD_CHUNK_SIZE,
  DISCORD_MAX_CONTENT,
  deliverViaDiscord,
  formatDiscordMessage,
  isDeliveryChannel,
  type DeliveryResult,
} from "@/lib/admin-broadcast/deliverDiscord";

// Discord DMs go out one by one; give each chunk room to finish.
export const maxDuration = 60;

const MAX_SUBJECT = 200;
const MAX_MESSAGE = 20000;

interface SendResult {
  name: string;
  email: string;
  ok: boolean;
  error?: string;
}

/**
 * POST /api/admin/broadcast  (GH#298)
 *
 * Admin composes a plain-text message and sends it to ONE recipient group
 * (mentors | mentees | collaborators | ambassadors). Recipients are resolved
 * from the existing collections; delivery reuses the shared Resend batch sender.
 * An audit doc is written to `admin-broadcasts/{id}` (mirrors email-blast).
 *
 * channel "email" (default) sends everything in this one request.
 * channel "discord" (GH#394) DMs each recipient through the bot, emailing anyone
 * without a linked Discord username or whose DM fails. It works in chunks of
 * DISCORD_CHUNK_SIZE: the first call stores the recipient list on the audit doc
 * and returns { done: false, broadcastId }; the client repeats the call with
 * { broadcastId } until done is true.
 */
export async function POST(request: NextRequest) {
  const access = await requireAdminAccess(request, "comms.broadcast");
  if (!access.ok) return access.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Request body required" }, { status: 400 });
  }

  const {
    group,
    subject,
    message,
    channel = "email",
    broadcastId,
  } = body as Record<string, unknown>;

  if (typeof broadcastId === "string" && broadcastId !== "") {
    return continueDiscordBroadcast(broadcastId);
  }

  if (!isDeliveryChannel(channel)) {
    return NextResponse.json({ error: "channel must be email or discord" }, { status: 400 });
  }

  if (!isBroadcastGroup(group)) {
    return NextResponse.json(
      { error: "group must be one of: mentors, mentees, owners, collaborators, ambassadors" },
      { status: 400 }
    );
  }

  if (!subject || typeof subject !== "string" || subject.trim() === "") {
    return NextResponse.json(
      { error: "subject is required and must be a non-empty string" },
      { status: 400 }
    );
  }

  if (subject.length > MAX_SUBJECT) {
    return NextResponse.json(
      { error: `subject must be ${MAX_SUBJECT} characters or fewer` },
      { status: 400 }
    );
  }

  if (!message || typeof message !== "string" || message.trim() === "") {
    return NextResponse.json(
      { error: "message is required and must be a non-empty string" },
      { status: 400 }
    );
  }

  if (message.length > MAX_MESSAGE) {
    return NextResponse.json(
      { error: `message must be ${MAX_MESSAGE} characters or fewer` },
      { status: 400 }
    );
  }

  const cleanSubject = subject.trim();

  // Resolve recipients from the existing collections for this group.
  const recipients = await resolveGroupRecipients(db, group);

  if (recipients.length === 0) {
    return NextResponse.json(
      { error: `No recipients with an email found for group "${BROADCAST_GROUP_LABELS[group]}"` },
      { status: 404 }
    );
  }

  const html = renderBroadcastHtml(message, cleanSubject);

  if (channel === "discord") {
    const discordContent = formatDiscordMessage(cleanSubject, message);
    if (discordContent.length > DISCORD_MAX_CONTENT) {
      return NextResponse.json(
        {
          error: `Discord messages are limited to ${DISCORD_MAX_CONTENT} characters including the subject. Shorten the message or send by email.`,
        },
        { status: 400 }
      );
    }

    const broadcastRef = db.collection("admin-broadcasts").doc();
    await broadcastRef.set({
      group,
      subject: cleanSubject,
      channel: "discord",
      status: "in_progress",
      sentBy: access.actor.uid,
      startedAt: FieldValue.serverTimestamp(),
      recipientCount: recipients.length,
      // Stored so later chunks work through a fixed list.
      recipients,
      discordContent,
      html,
      cursor: 0,
      sentCount: 0,
      failedCount: 0,
      viaDiscordCount: 0,
      viaEmailCount: 0,
    });

    await logAdminAction(
      access.actor,
      "comms.broadcast",
      { type: "admin_broadcast", id: broadcastRef.id, label: cleanSubject },
      { group, channel: "discord", recipientCount: recipients.length }
    );

    return continueDiscordBroadcast(broadcastRef.id);
  }

  // Pre-create Firestore audit doc (mirrors email-blast/route.ts).
  const broadcastRef = db.collection("admin-broadcasts").doc();
  await broadcastRef.set({
    group,
    subject: cleanSubject,
    status: "in_progress",
    sentBy: access.actor.uid,
    startedAt: FieldValue.serverTimestamp(),
    recipientCount: recipients.length,
  });

  await logAdminAction(
    access.actor,
    "comms.broadcast",
    { type: "admin_broadcast", id: broadcastRef.id, label: cleanSubject },
    { group, recipientCount: recipients.length }
  );

  const results: SendResult[] = [];

  try {
    const batchResults = await sendEmailBatch(
      recipients.map((r) => ({ to: r.email, subject: cleanSubject, html }))
    );

    for (let i = 0; i < recipients.length; i++) {
      const { ok, error } = batchResults[i];
      results.push({
        name: recipients[i].name,
        email: recipients[i].email,
        ok,
        ...(error ? { error } : {}),
      });
    }

    const sentCount = results.filter((r) => r.ok).length;
    const failedCount = results.filter((r) => !r.ok).length;

    await broadcastRef.update({
      status: "completed",
      completedAt: FieldValue.serverTimestamp(),
      sentCount,
      failedCount,
    });

    return NextResponse.json({
      broadcastId: broadcastRef.id,
      group,
      results,
      sent: sentCount,
      failed: failedCount,
    });
  } catch (err) {
    console.error("[admin-broadcast] POST send error:", err);

    const sentCount = results.filter((r) => r.ok).length;
    const failedCount = results.filter((r) => !r.ok).length;

    try {
      await broadcastRef.update({
        status: "errored",
        erroredAt: FieldValue.serverTimestamp(),
        errorMessage: err instanceof Error ? err.message : String(err),
        sentCount,
        failedCount,
      });
    } catch (updateErr) {
      console.error("[admin-broadcast] Failed to update Firestore on error:", updateErr);
    }

    return NextResponse.json(
      {
        error: "Broadcast partially failed",
        broadcastId: broadcastRef.id,
        results,
        sent: sentCount,
        failed: failedCount,
      },
      { status: 500 }
    );
  }
}

/** Send the next chunk of a Discord broadcast and record progress on its audit doc. */
async function continueDiscordBroadcast(broadcastId: string) {
  const ref = db.collection("admin-broadcasts").doc(broadcastId);
  const snap = await ref.get();
  const data = snap.data();
  if (!snap.exists || !data || data.channel !== "discord") {
    return NextResponse.json({ error: "Discord broadcast not found" }, { status: 404 });
  }
  if (data.status !== "in_progress") {
    return NextResponse.json(
      { error: `This broadcast is already ${data.status}` },
      { status: 409 }
    );
  }

  const recipients = (data.recipients ?? []) as BroadcastRecipient[];
  const cursor = (data.cursor as number) ?? 0;
  const chunk = recipients.slice(cursor, cursor + DISCORD_CHUNK_SIZE);

  // Claim the chunk before sending, so a repeated or parallel call for the same
  // broadcast cannot send it twice.
  const claimed = await db.runTransaction(async (tx) => {
    const fresh = await tx.get(ref);
    if (fresh.data()?.cursor !== cursor || fresh.data()?.status !== "in_progress") return false;
    tx.update(ref, { cursor: cursor + chunk.length });
    return true;
  });
  if (!claimed) {
    return NextResponse.json(
      { error: "This part of the broadcast is already being sent. Try again shortly." },
      { status: 409 }
    );
  }

  let results: DeliveryResult[];
  try {
    results = await deliverViaDiscord(
      chunk,
      { subject: data.subject, discordContent: data.discordContent, html: data.html },
      { sendDm: sendDirectMessage, sendEmails: sendEmailBatch }
    );
  } catch (err) {
    console.error("[admin-broadcast] Discord chunk error:", err);
    await ref.update({
      status: "errored",
      erroredAt: FieldValue.serverTimestamp(),
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json({ error: "Broadcast failed", broadcastId }, { status: 500 });
  }

  const sent = results.filter((r) => r.ok).length;
  const failed = results.length - sent;
  const viaDiscord = results.filter((r) => r.ok && r.via === "discord").length;
  const viaEmail = results.filter((r) => r.ok && r.via === "email").length;
  const processed = cursor + chunk.length;
  const done = processed >= recipients.length;

  await ref.update({
    sentCount: FieldValue.increment(sent),
    failedCount: FieldValue.increment(failed),
    viaDiscordCount: FieldValue.increment(viaDiscord),
    viaEmailCount: FieldValue.increment(viaEmail),
    ...(done ? { status: "completed", completedAt: FieldValue.serverTimestamp() } : {}),
  });

  return NextResponse.json({
    broadcastId,
    group: data.group,
    channel: "discord",
    results,
    sent,
    failed,
    processed,
    total: recipients.length,
    done,
  });
}
