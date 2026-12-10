/**
 * Admin broadcast: Discord delivery with email fallback (GH#394).
 *
 * Each recipient with a Discord username gets a bot DM. Anyone without a
 * username, or whose DM fails (not in the server, DMs closed), gets the same
 * message by email instead, so nobody is silently skipped.
 *
 * Senders are injected so the routing rules can be unit-tested.
 */

import type { BroadcastRecipient } from "@/lib/admin-broadcast/groups";

/** Discord rejects message content longer than this. */
export const DISCORD_MAX_CONTENT = 2000;

/** Recipients handled per request, so one call stays well inside the function timeout. */
export const DISCORD_CHUNK_SIZE = 25;

export type DeliveryChannel = "email" | "discord";

export function isDeliveryChannel(value: unknown): value is DeliveryChannel {
  return value === "email" || value === "discord";
}

export interface DeliveryResult {
  name: string;
  email: string;
  ok: boolean;
  via: "discord" | "email";
  error?: string;
}

export function formatDiscordMessage(subject: string, message: string): string {
  return `**${subject.trim()}**\n\n${message.trim()}`;
}

export interface DiscordDeliveryDeps {
  sendDm: (discordUsername: string, content: string) => Promise<boolean>;
  sendEmails: (
    emails: { to: string; subject: string; html: string }[]
  ) => Promise<{ ok: boolean; error?: string }[]>;
}

export async function deliverViaDiscord(
  recipients: BroadcastRecipient[],
  content: { subject: string; discordContent: string; html: string },
  deps: DiscordDeliveryDeps
): Promise<DeliveryResult[]> {
  const results: DeliveryResult[] = [];
  const fallback: BroadcastRecipient[] = [];

  // Sequential on purpose: the shared Discord helper already retries on 429,
  // and parallel DMs from one bot are what Discord's spam checks look for.
  for (const r of recipients) {
    let sent = false;
    if (r.discordUsername) {
      try {
        sent = await deps.sendDm(r.discordUsername, content.discordContent);
      } catch {
        sent = false;
      }
    }
    if (sent) {
      results.push({ name: r.name, email: r.email, ok: true, via: "discord" });
    } else {
      fallback.push(r);
    }
  }

  if (fallback.length > 0) {
    let emailResults: { ok: boolean; error?: string }[];
    try {
      emailResults = await deps.sendEmails(
        fallback.map((r) => ({ to: r.email, subject: content.subject, html: content.html }))
      );
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      emailResults = fallback.map(() => ({ ok: false, error }));
    }
    fallback.forEach((r, i) => {
      const res = emailResults[i] ?? { ok: false, error: "No result from email sender" };
      results.push({
        name: r.name,
        email: r.email,
        ok: res.ok,
        via: "email",
        ...(res.error ? { error: res.error } : {}),
      });
    });
  }

  return results;
}
