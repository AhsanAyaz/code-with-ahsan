"use client";

import { useState } from "react";
import {
  BROADCAST_GROUPS,
  BROADCAST_GROUP_LABELS,
  type BroadcastGroup,
} from "@/lib/admin-broadcast/groups";
import { adminFetch } from "@/lib/adminAccess/client";
import {
  DISCORD_MAX_CONTENT,
  formatDiscordMessage,
  type DeliveryChannel,
} from "@/lib/admin-broadcast/deliverDiscord";

type SendResult = {
  name: string;
  email: string;
  ok: boolean;
  via?: "discord" | "email";
  error?: string;
};

type SendResponse = {
  broadcastId: string;
  group: BroadcastGroup;
  results: SendResult[];
  sent: number;
  failed: number;
  /** Discord broadcasts only: progress across chunked requests. */
  processed?: number;
  total?: number;
  done?: boolean;
};

const MAX_SUBJECT = 200;
const MAX_MESSAGE = 20000;

export function BroadcastClient() {
  const [group, setGroup] = useState<BroadcastGroup>("mentors");
  const [channel, setChannel] = useState<DeliveryChannel>("discord");
  const [progress, setProgress] = useState<{ processed: number; total: number } | null>(null);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [showConfirm, setShowConfirm] = useState(false);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<SendResponse | null>(null);
  const [error, setError] = useState("");

  const discordLength = formatDiscordMessage(subject, message).length;
  const discordTooLong = channel === "discord" && discordLength > DISCORD_MAX_CONTENT;

  const canSend =
    !discordTooLong &&
    subject.trim() !== "" &&
    subject.length <= MAX_SUBJECT &&
    message.trim() !== "" &&
    message.length <= MAX_MESSAGE &&
    !sending;

  const handleSend = async () => {
    setSending(true);
    setError("");
    setResult(null);
    setProgress(null);
    try {
      let payload: Record<string, unknown> = { group, subject, message, channel };
      let total: SendResponse | null = null;
      // Discord broadcasts are sent in chunks: repeat with the broadcastId until done.
      for (;;) {
        const res = await adminFetch("/api/admin/broadcast", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(
            (data.error ?? `Failed to send (${res.status})`) +
              (total ? ` (stopped after ${total.sent + total.failed} recipients)` : "")
          );
          if (total) setResult(total);
          return;
        }
        const chunk = data as SendResponse;
        total = total
          ? {
              ...chunk,
              results: [...total.results, ...chunk.results],
              sent: total.sent + chunk.sent,
              failed: total.failed + chunk.failed,
            }
          : chunk;
        if (chunk.done === false && chunk.processed !== undefined && chunk.total !== undefined) {
          setProgress({ processed: chunk.processed, total: chunk.total });
          payload = { broadcastId: chunk.broadcastId };
          continue;
        }
        break;
      }
      setResult(total);
      // Clear the composer on success so the same message isn't re-sent by mistake.
      setSubject("");
      setMessage("");
    } catch {
      setError("Network error while sending the broadcast.");
    } finally {
      setSending(false);
      setShowConfirm(false);
      setProgress(null);
    }
  };

  return (
    <div className="space-y-6 max-w-2xl">
      <div>
        <h1 className="text-3xl font-bold">Direct Message Broadcast</h1>
        <p className="text-base-content/60 mt-1 text-sm">
          Compose a message and send it to one audience by Discord DM or email.
        </p>
      </div>

      {/* Recipient group */}
      <div className="form-control">
        <label className="label" htmlFor="broadcast-group">
          <span className="label-text font-semibold">Recipient group</span>
        </label>
        <select
          id="broadcast-group"
          className="select select-bordered"
          value={group}
          onChange={(e) => setGroup(e.target.value as BroadcastGroup)}
          disabled={sending}
        >
          {BROADCAST_GROUPS.map((g) => (
            <option key={g} value={g}>
              {BROADCAST_GROUP_LABELS[g]}
            </option>
          ))}
        </select>
      </div>

      {/* Delivery channel */}
      <div className="form-control">
        <label className="label" htmlFor="broadcast-channel">
          <span className="label-text font-semibold">Send via</span>
        </label>
        <select
          id="broadcast-channel"
          className="select select-bordered"
          value={channel}
          onChange={(e) => setChannel(e.target.value as DeliveryChannel)}
          disabled={sending}
        >
          <option value="discord">Discord DM (email if no Discord or DM fails)</option>
          <option value="email">Email only</option>
        </select>
      </div>

      {/* Subject */}
      <div className="form-control">
        <label className="label" htmlFor="broadcast-subject">
          <span className="label-text font-semibold">Subject</span>
          <span className="label-text-alt text-base-content/50">
            {subject.length}/{MAX_SUBJECT}
          </span>
        </label>
        <input
          id="broadcast-subject"
          type="text"
          className="input input-bordered"
          value={subject}
          maxLength={MAX_SUBJECT}
          placeholder="Subject line"
          onChange={(e) => setSubject(e.target.value)}
          disabled={sending}
        />
      </div>

      {/* Message */}
      <div className="form-control">
        <label className="label" htmlFor="broadcast-message">
          <span className="label-text font-semibold">Message</span>
          <span className="label-text-alt text-base-content/50">
            {message.length}/{MAX_MESSAGE}
          </span>
        </label>
        <textarea
          id="broadcast-message"
          className="textarea textarea-bordered min-h-40"
          value={message}
          maxLength={MAX_MESSAGE}
          placeholder="Write your message. Line breaks are preserved."
          onChange={(e) => setMessage(e.target.value)}
          disabled={sending}
        />
        {channel === "discord" && (
          <label className="label">
            <span
              className={`label-text-alt ${discordTooLong ? "text-error" : "text-base-content/50"}`}
            >
              Discord limit: {discordLength}/{DISCORD_MAX_CONTENT} characters including the subject
            </span>
          </label>
        )}
      </div>

      {error && (
        <div className="alert alert-error">
          <span>{error}</span>
        </div>
      )}

      {result && (
        <div className={`alert ${result.failed === 0 ? "alert-success" : "alert-warning"}`}>
          <div>
            <p className="font-semibold">
              Broadcast to {BROADCAST_GROUP_LABELS[result.group]} complete.
            </p>
            <p className="text-sm">
              {result.sent} sent
              {result.failed > 0 ? `, ${result.failed} failed` : ""}.
            </p>
            {result.results.some((r) => r.via) && (
              <p className="text-sm">
                {result.results.filter((r) => r.ok && r.via === "discord").length} by Discord DM,{" "}
                {result.results.filter((r) => r.ok && r.via === "email").length} by email.
              </p>
            )}
            {result.failed > 0 && (
              <ul className="text-sm list-disc ml-5 mt-1">
                {result.results
                  .filter((r) => !r.ok)
                  .map((r) => (
                    <li key={r.email}>
                      {r.name}: {r.error ?? "not delivered"}
                    </li>
                  ))}
              </ul>
            )}
          </div>
        </div>
      )}

      <div className="flex justify-end">
        <button
          className="btn btn-primary"
          onClick={() => setShowConfirm(true)}
          disabled={!canSend}
        >
          Review &amp; Send
        </button>
      </div>

      {/* Confirm dialog */}
      {showConfirm && (
        <dialog className="modal modal-open">
          <div className="modal-box">
            <h3 className="font-bold text-lg">Send this broadcast?</h3>
            <p className="py-2 text-sm">
              This will{" "}
              {channel === "discord"
                ? "send a Discord DM (or an email, for anyone not reachable on Discord) to"
                : "email"}{" "}
              <strong>all {BROADCAST_GROUP_LABELS[group]}</strong> with the subject &ldquo;
              {subject.trim()}&rdquo;. This cannot be undone.
            </p>
            <div className="modal-action">
              <button
                className="btn btn-ghost"
                onClick={() => setShowConfirm(false)}
                disabled={sending}
              >
                Cancel
              </button>
              <button className="btn btn-primary" onClick={handleSend} disabled={sending}>
                {sending ? (
                  <>
                    <span className="loading loading-spinner loading-sm"></span>
                    {progress ? `Sending ${progress.processed}/${progress.total}…` : "Sending…"}
                  </>
                ) : (
                  "Yes, send"
                )}
              </button>
            </div>
          </div>
          <form method="dialog" className="modal-backdrop">
            <button onClick={() => setShowConfirm(false)}>close</button>
          </form>
        </dialog>
      )}
    </div>
  );
}
