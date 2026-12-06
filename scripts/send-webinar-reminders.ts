#!/usr/bin/env npx tsx
/**
 * Send Scheduled Community Webinar Reminders & Run Lifecycle Checks
 *
 * Runs every 30 minutes via GitHub Actions to dispatch 24h/1h webinar reminders,
 * post-event AudienceMeter feedback emails, and auto-complete events >2h past endAt.
 *
 * Usage:
 *   npx tsx scripts/send-webinar-reminders.ts
 */

import "dotenv/config";
import { config } from "dotenv";
config({ path: ".env.local" });

if (!process.env.FIREBASE_SERVICE_ACCOUNT_KEY && process.env.FIREBASE_SERVICE_ACCOUNT) {
  process.env.FIREBASE_SERVICE_ACCOUNT_KEY = process.env.FIREBASE_SERVICE_ACCOUNT;
}

async function main() {
  const { runScheduledEventReminders } = await import("../src/lib/events/reminders");
  const summary = await runScheduledEventReminders();
  console.log(
    JSON.stringify({
      ok: true,
      timestamp: new Date().toISOString(),
      ...summary,
    })
  );
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Fatal error running webinar reminders:", err);
    process.exit(1);
  });
