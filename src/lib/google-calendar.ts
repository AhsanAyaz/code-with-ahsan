/**
 * Google Calendar Integration Library
 *
 * Handles:
 * - OAuth 2.0 authentication flow
 * - Secure token storage with AES-256-GCM encryption
 * - Calendar event creation with Google Meet conferencing
 * - Calendar event deletion with attendee notifications
 * - Automatic token refresh
 */

import { google, type Auth } from "googleapis";
import { createCipheriv, createDecipheriv, randomBytes } from "crypto";
import { db } from "@/lib/firebaseAdmin";
import { createLogger } from "@/lib/logger";

type OAuth2Client = Auth.OAuth2Client;

const logger = createLogger("google-calendar");
const ALGORITHM = "aes-256-gcm";

/**
 * Check if Google Calendar integration is configured.
 * Returns false if required environment variables are missing.
 */
export function isCalendarConfigured(): boolean {
  return !!(
    process.env.GOOGLE_CLIENT_ID &&
    process.env.GOOGLE_CLIENT_SECRET &&
    process.env.GOOGLE_REDIRECT_URI
  );
}

/**
 * Create an OAuth2 client for Google Calendar API.
 */
export function getOAuthClient() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
}

/**
 * Generate OAuth authorization URL for a mentor.
 * The mentorId is passed via the state parameter.
 */
export function getAuthUrl(mentorId: string): string {
  const client = getOAuthClient();
  return client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent", // Force consent to always get refresh_token
    scope: [
      "https://www.googleapis.com/auth/calendar.events",
      "https://www.googleapis.com/auth/calendar.readonly",
    ],
    state: mentorId, // Pass mentorId through OAuth flow
  });
}

/**
 * Exchange OAuth authorization code for access/refresh tokens.
 */
export async function exchangeCodeForTokens(code: string) {
  const client = getOAuthClient();
  try {
    const { tokens } = await client.getToken(code);
    logger.info("Successfully exchanged code for tokens", {
      hasAccessToken: !!tokens.access_token,
      hasRefreshToken: !!tokens.refresh_token,
    });
    return tokens;
  } catch (error) {
    logger.error("Failed to exchange code for tokens", { error });
    throw error;
  }
}

/**
 * Encrypt a token using AES-256-GCM.
 * Returns format: iv:authTag:encryptedData
 */
export function encryptToken(token: string): string {
  const key = Buffer.from(process.env.GOOGLE_CALENDAR_ENCRYPTION_KEY || "", "hex");
  const iv = randomBytes(16);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  let encrypted = cipher.update(token, "utf8", "hex");
  encrypted += cipher.final("hex");
  const authTag = cipher.getAuthTag().toString("hex");
  return `${iv.toString("hex")}:${authTag}:${encrypted}`;
}

/**
 * Decrypt a token encrypted with encryptToken.
 */
export function decryptToken(encryptedData: string): string {
  const key = Buffer.from(process.env.GOOGLE_CALENDAR_ENCRYPTION_KEY || "", "hex");
  const [ivHex, authTagHex, encrypted] = encryptedData.split(":");
  const iv = Buffer.from(ivHex, "hex");
  const authTag = Buffer.from(authTagHex, "hex");
  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  let decrypted = decipher.update(encrypted, "hex", "utf8");
  decrypted += decipher.final("utf8");
  return decrypted;
}

/**
 * Get an authenticated calendar client for a mentor.
 * Returns null if the mentor hasn't connected their Google Calendar.
 */
export async function getMentorCalendarClient(mentorId: string) {
  try {
    let profileDoc = await db.collection("mentorship_profiles").doc(mentorId).get();
    let profile = profileDoc.exists ? profileDoc.data() : null;

    if (!profile) {
      const profileQuery = await db
        .collection("mentorship_profiles")
        .where("uid", "==", mentorId)
        .limit(1)
        .get();

      if (!profileQuery.empty) {
        profileDoc = profileQuery.docs[0];
        profile = profileDoc.data();
      }
    }

    if (!profile) {
      logger.warn("Mentor profile not found", { mentorId });
      throw new Error("Mentor profile not found");
    }

    if (!profile.googleCalendarRefreshToken) {
      logger.info("Mentor has not connected Google Calendar", { mentorId });
      return null; // Calendar not connected
    }

    const client = getOAuthClient();
    const refreshToken = decryptToken(profile.googleCalendarRefreshToken);
    client.setCredentials({ refresh_token: refreshToken });

    // Listen for token refresh and update stored token
    client.on("tokens", async (tokens) => {
      if (tokens.refresh_token) {
        try {
          await profileDoc.ref.update({
            googleCalendarRefreshToken: encryptToken(tokens.refresh_token),
          });
          logger.info("Updated refresh token after auto-refresh", { mentorId });
        } catch (error) {
          logger.error("Failed to update refresh token", { mentorId, error });
        }
      }
    });

    return client;
  } catch (error) {
    logger.error("Failed to get mentor calendar client", { mentorId, error });
    throw error;
  }
}

/**
 * Create a calendar event for a booking with Google Meet conferencing.
 * Returns the Google Calendar event ID, or null if calendar not connected.
 */
export async function createCalendarEvent(
  mentorId: string,
  booking: {
    id: string;
    startTime: Date;
    endTime: Date;
    timezone: string;
    menteeName: string;
    menteeEmail?: string;
  }
): Promise<string | null> {
  try {
    const authClient = await getMentorCalendarClient(mentorId);
    if (!authClient) {
      logger.info("Cannot create calendar event - calendar not connected", {
        mentorId,
        bookingId: booking.id,
      });
      return null;
    }

    const calendar = google.calendar({ version: "v3", auth: authClient });

    const event = {
      summary: `Mentorship Session with ${booking.menteeName}`,
      description: `Mentorship session booked via Code with Ahsan platform.\n\nBooking ID: ${booking.id}`,
      start: {
        dateTime: booking.startTime.toISOString(),
        timeZone: booking.timezone,
      },
      end: {
        dateTime: booking.endTime.toISOString(),
        timeZone: booking.timezone,
      },
      attendees: booking.menteeEmail ? [{ email: booking.menteeEmail }] : [],
      conferenceData: {
        createRequest: {
          requestId: `booking-${booking.id}`,
          conferenceSolutionKey: { type: "hangoutsMeet" },
        },
      },
      reminders: {
        useDefault: false,
        overrides: [
          { method: "email", minutes: 60 },
          { method: "popup", minutes: 15 },
        ],
      },
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const response = await (calendar.events.insert as any)({
      calendarId: "primary",
      conferenceDataVersion: 1,
      requestBody: event,
      sendUpdates: "all",
    });

    logger.info("Created calendar event", {
      mentorId,
      bookingId: booking.id,
      eventId: response.data?.id,
    });

    return response.data?.id || null;
  } catch (error) {
    logger.error("Failed to create calendar event", {
      mentorId,
      bookingId: booking.id,
      error,
    });
    throw error;
  }
}

interface CalendarEventResponseData {
  id?: string | null;
  hangoutLink?: string | null;
  conferenceData?: {
    entryPoints?: Array<{
      entryPointType?: string | null;
      uri?: string | null;
    }> | null;
  } | null;
}

function extractMeetLink(data: CalendarEventResponseData | undefined): string | null {
  return (
    data?.hangoutLink ||
    data?.conferenceData?.entryPoints?.find((ep) => ep.entryPointType === "video")?.uri ||
    null
  );
}

/**
 * Resolve the canonical webinar owner email whose Google Calendar & Meet
 * license (recording, participant limits, Gemini AI summaries) should host
 * all community webinars.
 */
export function getWebinarHostCalendarEmail(): string {
  return (
    process.env.WEBINAR_HOST_CALENDAR_EMAIL?.trim() ||
    process.env.ADMIN_EMAIL?.trim() ||
    "ahsan.ubitian@gmail.com"
  );
}

/**
 * Resolve the canonical host (admin) Google Calendar OAuth2 client.
 *
 * Lookup order:
 * 1. `mentorship_profiles` matching `adminEmail` with a stored refresh token.
 * 2. Unless `options.strictEmail` is true: `mentorship_profiles` with `isAdmin == true` and a stored refresh token.
 * 3. Development + Firestore emulator ONLY: any profile with `googleCalendarConnected == true`.
 *
 * Returns `null` when no canonical host calendar is connected.
 */
export async function getAdminCalendarClient(
  adminEmail: string = process.env.ADMIN_EMAIL || "ahsan.ubitian@gmail.com",
  options?: { strictEmail?: boolean }
): Promise<{ authClient: OAuth2Client; hostCalendarEmail: string } | null> {
  try {
    let mentorId: string | null = null;
    let hostCalendarEmail: string | null = null;

    // 1. Try matching by canonical host email
    const emailQuery = await db
      .collection("mentorship_profiles")
      .where("email", "==", adminEmail)
      .limit(1)
      .get();

    if (!emailQuery.empty && emailQuery.docs[0].data().googleCalendarRefreshToken) {
      const data = emailQuery.docs[0].data();
      mentorId = data.uid || emailQuery.docs[0].id;
      hostCalendarEmail = data.email || adminEmail;
    }

    // 2. Try matching by isAdmin flag (skipped when strictEmail is true so webinars
    // never fall back to another admin's personal Gmail without Workspace Meet features)
    if (!mentorId && !options?.strictEmail) {
      const adminQuery = await db
        .collection("mentorship_profiles")
        .where("isAdmin", "==", true)
        .limit(1)
        .get();

      if (!adminQuery.empty && adminQuery.docs[0].data().googleCalendarRefreshToken) {
        const data = adminQuery.docs[0].data();
        mentorId = data.uid || adminQuery.docs[0].id;
        hostCalendarEmail = data.email || adminEmail;
      }
    }

    // 3. Fallback (dev emulator only): Find ANY profile that has a connected Google Calendar
    if (
      !mentorId &&
      process.env.NODE_ENV === "development" &&
      !!process.env.FIRESTORE_EMULATOR_HOST
    ) {
      const anyConnectedQuery = await db
        .collection("mentorship_profiles")
        .where("googleCalendarConnected", "==", true)
        .limit(1)
        .get();

      if (!anyConnectedQuery.empty) {
        const data = anyConnectedQuery.docs[0].data();
        mentorId = data.uid || anyConnectedQuery.docs[0].id;
        hostCalendarEmail = data.email || adminEmail;
        logger.info("Using connected calendar from profile (emulator fallback)", {
          mentorId,
        });
      }
    }

    if (!mentorId) {
      logger.info("No canonical host profile with connected Google Calendar found");
      return null;
    }

    const authClient = await getMentorCalendarClient(mentorId);

    if (!authClient) {
      logger.info("Google Calendar client not authenticated", { mentorId });
      return null;
    }

    return {
      authClient,
      hostCalendarEmail: hostCalendarEmail || adminEmail,
    };
  } catch (error) {
    logger.error("Failed to resolve canonical host calendar client", { error });
    return null;
  }
}

/**
 * Create a calendar event for a paid consulting session with Google Meet conferencing.
 * Returns the Google Calendar event ID and Google Meet URL.
 */
export async function createConsultingCalendarEvent(
  booking: {
    id: string;
    packageName: string;
    startTime: Date;
    endTime: Date;
    timezone: string;
    clientName: string;
    clientEmail: string;
    clientNotes?: string;
  },
  adminEmail: string = process.env.ADMIN_EMAIL || "ahsan.ubitian@gmail.com"
): Promise<{ eventId: string | null; meetLink: string | null }> {
  try {
    const adminClient = await getAdminCalendarClient(adminEmail);

    if (!adminClient) {
      return { eventId: null, meetLink: null };
    }

    const { authClient, hostCalendarEmail } = adminClient;
    const calendar = google.calendar({ version: "v3", auth: authClient });

    const event = {
      summary: `Consultation: ${booking.clientName} - ${booking.packageName}`,
      description: `1:1 Consultation with Ahsan Ayaz\n\nClient: ${booking.clientName} (${booking.clientEmail})\nSession: ${booking.packageName}\n${booking.clientNotes ? `Agenda / Notes: ${booking.clientNotes}\n` : ""}\nBooking ID: ${booking.id}`,
      start: {
        dateTime: booking.startTime.toISOString(),
        timeZone: booking.timezone,
      },
      end: {
        dateTime: booking.endTime.toISOString(),
        timeZone: booking.timezone,
      },
      attendees: [
        { email: hostCalendarEmail, displayName: "Muhammad Ahsan Ayaz" },
        { email: booking.clientEmail, displayName: booking.clientName },
      ],
      conferenceData: {
        createRequest: {
          requestId: `consulting-${booking.id}`,
          conferenceSolutionKey: { type: "hangoutsMeet" },
        },
      },
      reminders: {
        useDefault: false,
        overrides: [
          { method: "email", minutes: 60 },
          { method: "popup", minutes: 15 },
        ],
      },
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const response = await (calendar.events.insert as any)({
      calendarId: "primary",
      conferenceDataVersion: 1,
      requestBody: event,
      sendUpdates: "all",
    });

    const eventId = response.data?.id || null;
    const meetLink = extractMeetLink(response.data);

    logger.info("Created consulting calendar event", {
      bookingId: booking.id,
      eventId,
      meetLink,
    });

    return { eventId, meetLink };
  } catch (error) {
    logger.error("Failed to create consulting calendar event", {
      bookingId: booking.id,
      error,
    });
    return { eventId: null, meetLink: null };
  }
}

function normalizeWebinarSpeakerEmails(
  speakerEmails: string[] | undefined,
  hostCalendarEmail: string
): string[] {
  const hostLower = hostCalendarEmail.trim().toLowerCase();
  const seen = new Set<string>();
  const valid: string[] = [];

  for (const raw of speakerEmails ?? []) {
    const trimmed = raw.trim();
    const lower = trimmed.toLowerCase();
    if (!trimmed || lower === hostLower || seen.has(lower)) {
      continue;
    }
    seen.add(lower);
    valid.push(trimmed);
  }

  return valid;
}

/**
 * Create a canonical host Google Calendar event with Google Meet conferencing for a webinar.
 * Attendees include only the host (and optional speaker emails), never webinar registrants.
 */
export async function createWebinarCalendarEvent(
  input: {
    eventId: string;
    title: string;
    description: string;
    startAt: Date;
    endAt: Date;
    timezone: string;
    speakerEmails?: string[];
  },
  adminEmail?: string
): Promise<{
  calendarEventId: string | null;
  meetLink: string | null;
  hostCalendarEmail: string | null;
}> {
  try {
    const targetEmail = adminEmail?.trim() || getWebinarHostCalendarEmail();
    const adminClient = await getAdminCalendarClient(targetEmail, { strictEmail: true });
    if (!adminClient) {
      return {
        calendarEventId: null,
        meetLink: null,
        hostCalendarEmail: null,
      };
    }

    const { authClient, hostCalendarEmail } = adminClient;
    const calendar = google.calendar({ version: "v3", auth: authClient });

    const validSpeakerEmails = normalizeWebinarSpeakerEmails(
      input.speakerEmails,
      hostCalendarEmail
    );

    const attendees = [
      { email: hostCalendarEmail },
      ...validSpeakerEmails.map((email) => ({ email })),
    ];
    const sendUpdates = validSpeakerEmails.length > 0 ? "all" : "none";

    const event = {
      summary: input.title,
      description: input.description,
      start: {
        dateTime: input.startAt.toISOString(),
        timeZone: input.timezone,
      },
      end: {
        dateTime: input.endAt.toISOString(),
        timeZone: input.timezone,
      },
      attendees,
      conferenceData: {
        createRequest: {
          requestId: `webinar-${input.eventId}`,
          conferenceSolutionKey: { type: "hangoutsMeet" },
        },
      },
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const response = await (calendar.events.insert as any)({
      calendarId: "primary",
      conferenceDataVersion: 1,
      requestBody: event,
      sendUpdates,
    });

    const calendarEventId = response.data?.id || null;
    const meetLink = extractMeetLink(response.data);

    logger.info("Created webinar calendar event", {
      eventId: input.eventId,
      calendarEventId,
      meetLink,
    });

    return {
      calendarEventId,
      meetLink,
      hostCalendarEmail,
    };
  } catch (error) {
    logger.error("Failed to create webinar calendar event", {
      eventId: input.eventId,
      error,
    });
    return {
      calendarEventId: null,
      meetLink: null,
      hostCalendarEmail: null,
    };
  }
}

/**
 * Patch an existing webinar Google Calendar event's metadata, timing, and optional speaker attendees.
 * Sends Calendar invite/update emails to attendees when speaker emails are included or `notifyAttendees` is true.
 * Returns true on success, false if calendar is disconnected or update fails.
 */
export async function updateWebinarCalendarEvent(
  calendarEventId: string,
  input: {
    title: string;
    description: string;
    startAt: Date;
    endAt: Date;
    timezone: string;
    speakerEmails?: string[];
    notifyAttendees?: boolean;
  },
  adminEmail?: string
): Promise<boolean> {
  const trimmedEventId = calendarEventId?.trim();
  if (!trimmedEventId) {
    return false;
  }

  try {
    const targetEmail = adminEmail?.trim() || getWebinarHostCalendarEmail();
    const adminClient = await getAdminCalendarClient(targetEmail, { strictEmail: true });
    if (!adminClient) {
      logger.info("Cannot update webinar calendar event - calendar not connected", {
        calendarEventId: trimmedEventId,
      });
      return false;
    }

    const { authClient, hostCalendarEmail } = adminClient;
    const calendar = google.calendar({
      version: "v3",
      auth: authClient,
    });

    const requestBody: {
      summary: string;
      description: string;
      start: { dateTime: string; timeZone: string };
      end: { dateTime: string; timeZone: string };
      attendees?: Array<{ email: string }>;
    } = {
      summary: input.title,
      description: input.description,
      start: {
        dateTime: input.startAt.toISOString(),
        timeZone: input.timezone,
      },
      end: {
        dateTime: input.endAt.toISOString(),
        timeZone: input.timezone,
      },
    };

    let validSpeakerEmails: string[] = [];
    if (input.speakerEmails !== undefined) {
      validSpeakerEmails = normalizeWebinarSpeakerEmails(input.speakerEmails, hostCalendarEmail);
      requestBody.attendees = [
        { email: hostCalendarEmail },
        ...validSpeakerEmails.map((email) => ({ email })),
      ];
    }

    const sendUpdates =
      input.notifyAttendees !== undefined
        ? input.notifyAttendees
          ? "all"
          : "none"
        : validSpeakerEmails.length > 0
          ? "all"
          : "none";

    await calendar.events.patch({
      calendarId: "primary",
      eventId: trimmedEventId,
      sendUpdates,
      requestBody,
    });

    logger.info("Updated webinar calendar event", {
      calendarEventId: trimmedEventId,
      sendUpdates,
      speakerCount: input.speakerEmails !== undefined ? validSpeakerEmails.length : undefined,
    });
    return true;
  } catch (error) {
    logger.error("Failed to update webinar calendar event", {
      calendarEventId: trimmedEventId,
      error,
    });
    return false;
  }
}

/**
 * Delete a webinar Google Calendar event. Defaults to `sendUpdates: "none"` unless
 * `options.notifyAttendees` is true (e.g. when speakers were invited on the calendar event).
 * Treats 404/410 (already deleted) as success. Returns false if calendar is disconnected or deletion fails.
 */
export async function deleteWebinarCalendarEvent(
  calendarEventId: string,
  adminEmail?: string,
  options?: { notifyAttendees?: boolean }
): Promise<boolean> {
  const trimmedEventId = calendarEventId?.trim();
  if (!trimmedEventId) {
    return false;
  }

  try {
    const targetEmail = adminEmail?.trim() || getWebinarHostCalendarEmail();
    const adminClient = await getAdminCalendarClient(targetEmail, { strictEmail: true });
    if (!adminClient) {
      logger.info("Cannot delete webinar calendar event - calendar not connected", {
        calendarEventId: trimmedEventId,
      });
      return false;
    }

    const calendar = google.calendar({
      version: "v3",
      auth: adminClient.authClient,
    });

    const sendUpdates = options?.notifyAttendees ? "all" : "none";

    await calendar.events.delete({
      calendarId: "primary",
      eventId: trimmedEventId,
      sendUpdates,
    });

    logger.info("Deleted webinar calendar event", {
      calendarEventId: trimmedEventId,
      sendUpdates,
    });
    return true;
  } catch (error) {
    const err = error as {
      code?: number | string;
      status?: number;
      response?: { status?: number };
    };
    const status = err?.response?.status ?? err?.status ?? err?.code;
    if (Number(status) === 404 || Number(status) === 410) {
      logger.info("Webinar calendar event already deleted", {
        calendarEventId: trimmedEventId,
        status,
      });
      return true;
    }

    logger.error("Failed to delete webinar calendar event", {
      calendarEventId: trimmedEventId,
      error,
    });
    return false;
  }
}

/**
 * Delete a calendar event and send cancellation notifications to attendees.
 * Returns true if successful, false if calendar not connected.
 */
export async function deleteCalendarEvent(mentorId: string, eventId: string): Promise<boolean> {
  try {
    const authClient = await getMentorCalendarClient(mentorId);
    if (!authClient) {
      logger.info("Cannot delete calendar event - calendar not connected", {
        mentorId,
        eventId,
      });
      return false;
    }

    const calendar = google.calendar({ version: "v3", auth: authClient });

    await calendar.events.delete({
      calendarId: "primary",
      eventId,
      sendUpdates: "all", // Send cancellation emails to attendees
    });

    logger.info("Deleted calendar event", {
      mentorId,
      eventId,
    });

    return true;
  } catch (error) {
    logger.error("Failed to delete calendar event", {
      mentorId,
      eventId,
      error,
    });
    throw error;
  }
}
