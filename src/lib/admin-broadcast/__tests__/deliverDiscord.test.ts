import { describe, it, expect, vi } from "vitest";
import {
  deliverViaDiscord,
  formatDiscordMessage,
  isDeliveryChannel,
} from "@/lib/admin-broadcast/deliverDiscord";

const content = { subject: "Hello", discordContent: "**Hello**\n\nHi", html: "<p>Hi</p>" };

describe("deliverViaDiscord", () => {
  it("DMs people with a Discord username and emails the rest", async () => {
    const sendDm = vi.fn(async () => true);
    const sendEmails = vi.fn(async (emails: unknown[]) => emails.map(() => ({ ok: true })));
    const results = await deliverViaDiscord(
      [
        { name: "Ann", email: "ann@example.com", discordUsername: "ann_dev" },
        { name: "Bob", email: "bob@example.com" },
      ],
      content,
      { sendDm, sendEmails }
    );
    expect(sendDm).toHaveBeenCalledWith("ann_dev", content.discordContent);
    expect(sendEmails).toHaveBeenCalledWith([
      { to: "bob@example.com", subject: "Hello", html: "<p>Hi</p>" },
    ]);
    expect(results).toEqual([
      { name: "Ann", email: "ann@example.com", ok: true, via: "discord" },
      { name: "Bob", email: "bob@example.com", ok: true, via: "email" },
    ]);
  });

  it("falls back to email when the DM fails or throws", async () => {
    const sendDm = vi.fn().mockResolvedValueOnce(false).mockRejectedValueOnce(new Error("boom"));
    const sendEmails = vi.fn(async () => [{ ok: true }, { ok: false, error: "bounced" }]);
    const results = await deliverViaDiscord(
      [
        { name: "Ann", email: "ann@example.com", discordUsername: "gone" },
        { name: "Cy", email: "cy@example.com", discordUsername: "closed_dms" },
      ],
      content,
      { sendDm, sendEmails }
    );
    expect(results).toEqual([
      { name: "Ann", email: "ann@example.com", ok: true, via: "email" },
      { name: "Cy", email: "cy@example.com", ok: false, via: "email", error: "bounced" },
    ]);
  });

  it("marks fallback recipients failed when the email sender throws", async () => {
    const results = await deliverViaDiscord([{ name: "Bob", email: "bob@example.com" }], content, {
      sendDm: vi.fn(),
      sendEmails: vi.fn().mockRejectedValue(new Error("Resend down")),
    });
    expect(results).toEqual([
      { name: "Bob", email: "bob@example.com", ok: false, via: "email", error: "Resend down" },
    ]);
  });

  it("skips the email sender when every DM succeeds", async () => {
    const sendEmails = vi.fn();
    await deliverViaDiscord(
      [{ name: "Ann", email: "ann@example.com", discordUsername: "ann_dev" }],
      content,
      { sendDm: vi.fn(async () => true), sendEmails }
    );
    expect(sendEmails).not.toHaveBeenCalled();
  });
});

describe("formatDiscordMessage / isDeliveryChannel", () => {
  it("bolds the subject above the message", () => {
    expect(formatDiscordMessage(" Hi ", " body ")).toBe("**Hi**\n\nbody");
  });
  it("accepts only email and discord", () => {
    expect(isDeliveryChannel("email")).toBe(true);
    expect(isDeliveryChannel("discord")).toBe(true);
    expect(isDeliveryChannel("sms")).toBe(false);
    expect(isDeliveryChannel(undefined)).toBe(false);
  });
});
