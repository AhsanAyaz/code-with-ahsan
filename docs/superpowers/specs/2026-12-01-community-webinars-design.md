# Community Webinars, Registrations & Event Portal Design

**Date:** 2026-12-01
**Status:** Approved
**Author:** Brainstorming session with Ahsan Ayaz

---

## 1. Intent & Why

Code with Ahsan runs regular online community webinars, workshops, and tech talks. Today, running a webinar with registrations, email reminders, and attendance tracking requires stitching together external tools (Google Forms, manual email blasts, or paid add-ons like Restream's $99/mo Webinar suite), while publishing or updating event details and post-event highlights requires manually authoring and committing static MDX files in `src/content/events/`.

This project adds native webinar & community event management directly into `codewithahsan.dev`:
- **Registrations & 1-click RSVPs** on event pages so the team knows realistic expected attendance.
- **Private Google Meet rooms** auto-created on the canonical host Google Calendar via the existing OAuth integration, with **personal tracked join links** to measure actual attendance (names, emails, join timestamps).
- **Automated + manual Resend email cadence** (instant confirmation with `.ics` invite, 24h RSVP reminder, 1h join reminder, post-event AudienceMeter feedback & recap).
- **Core-team event portal** in `/admin/events` where admins and moderators create events in Markdown, upload post-event screenshots, paste Google Meet AI summaries and recording links, and publish updates live without git commits or redeploys.

No video streaming infrastructure is built—Google Meet handles the live room.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- End-to-end online webinar lifecycle inside `codewithahsan.dev`: plan/create → open registrations → confirm RSVPs → send reminders → host via Google Meet & track attendance → send AudienceMeter feedback link → publish post-event recap, screenshots, and recording links.
- Open registration (Name + Email, no login required; pre-filled & linked to Firebase UID if signed in) with an extendable answer schema for future custom questions.
- Accurate attendance stats (`Registered → Confirmed RSVP → Attended` funnel + CSV export) that work on both consumer Gmail and Google Workspace accounts.
- AudienceMeter integration via session PIN or URL (`https://app.audiencemeter.pro/s/<pin>`) so post-event feedback emails and completed event pages link straight to the session.
- Seamless coexistence with the 24 existing static MDX events in `src/content/events/` and existing hackathon winners management in `/admin/events`.

### Non-Goals (v1)
- Video streaming, RTMP ingestion, or multistreaming.
- Native registration for **in-person / physical-venue events** (v1 native registration is strictly for online / Google Meet events; in-person events can still be created, published, and recapped in `/admin/events` with `registrationEnabled: false`).
- Per-staff Google Calendar OAuth / selectable host calendars (v1 uses one canonical host calendar + manual Meet link fallback).
- Speaker registration/proposal portal (currently Google Forms; deferred to a future phase, though the event schema reserves `speakerProposalId` and structured `speakers[]`).
- Per-event custom registration form builder UI (v1 uses fixed fields with an extendable `answers` map + reserved `formSchema` field).
- Programmatic creation or live API verification of AudienceMeter sessions (v1 pastes an existing AudienceMeter PIN or URL with a live preview link).
- Migrating the 24 legacy MDX archive events into Firestore.
- Paid ticketing / Stripe checkout, automated waitlist promotion, or automated "event rescheduled" email blasts.

### Anti-Goals (Failure Modes to Avoid)
- **Leaking PII or private Meet URLs via client Firestore rules:** `events/{eventId}/{document=**}` is publicly readable (`allow read: if true`) for live hackathon winners. Webinar docs, Meet links, registrant emails, and tokens MUST NEVER be stored under `events/{eventId}`.
- **Google Calendar bulk-invite throttling or guest-email exposure:** Never add webinar registrants as attendees on the host's Google Calendar event. Registrants receive `.ics` calendar attachments and "Add to Google Calendar" links via Resend.
- **Booking onto a random mentor's Google Calendar in production:** The legacy fallback in `google-calendar.ts` ("any connected `mentorship_profiles` doc") MUST be dev-emulator-only; production may only use the canonical host calendar.
- **Bot/email-scanner false positives on RSVP or Attendance:** Corporate email scanners (SafeLinks, Mimecast, etc.) pre-fetch `GET` URLs inside emails. Neither `/rsvp` nor `/join` may mutate Firestore state on a bare `GET` request.
- **Deploy-gated edits or Vercel 4.5 MB upload failures:** Core team members must not need git access or a Vercel rebuild to update events, and image uploads (up to 10 MB) must go direct-to-Storage via signed upload URLs rather than proxying file bytes through Next.js API routes.
- **Duplicate, skipped, or premature emails:** Cron retries must never double-send reminders, manually marking an event `completed` shortly after wrap-up must NOT skip the post-event feedback email, and feedback emails must not fire while a webinar is still in progress.

---

## 3. Constraints & Codebase Context

- **Firestore Security Rules (`firestore.rules`):** New collections (`community_events`, `event_registrations`) MUST be server-only (`allow read, write: if false;`), matching `ambassador_events` and `monthly_reports`. All reads and writes go through Next.js Server Components / API routes using Firebase Admin SDK (`src/lib/firebaseAdmin.ts`).
- **Firestore Composite Indexes (`firestore.indexes.json`):** Per `AGENTS.md`, every query requiring a composite index MUST add it to `firestore.indexes.json` in the same commit and pass `npm run check:firestore-indexes`.
- **Firebase Storage (`storage.rules`) & Vercel 4.5 MB Limit:** Default-deny policy in `storage.rules`; Vercel rejects serverless request bodies > 4.5 MB (`413`). Event banners and screenshots follow the repo's existing two-step v4 signed upload URL pattern (`src/app/api/ambassador/applications/student-id-upload-url/route.ts` + `/api/dev/storage-upload` in dev emulator + `cors.json` already allowing `PUT` from `codewithahsan.dev` / `www.codewithahsan.dev`), storing files under `community-events/{eventId}/{assetId}.{ext}` with public read access.
- **Google Calendar / Meet (`src/lib/google-calendar.ts`):** Already implements OAuth 2.0 + AES-256-GCM encrypted refresh tokens on `mentorship_profiles` and `conferenceData.createRequest` (`hangoutsMeet`). Must support a manual `meetLink` fallback when Calendar is disconnected or a guest speaker hosts the call.
- **Resend Email (`src/lib/email.ts`):** `sendEmail` already supports `attachments?: EmailAttachment[]`; `sendEmailBatch` chunks at 100 emails per API call. Mentorship-branded `wrapEmailHtml` must NOT be reused verbatim—events need their own Code with Ahsan Events email layout.
- **Build-Time Safety (`src/app/sitemap.ts` & `generateStaticParams`):** `getEvents()` runs during `next build` where Firebase Admin credentials may be absent in CI. Firestore reads in `contentProvider.ts` must fail-open to MDX-only with a logged warning when Admin SDK cannot connect.
- **Admin RBAC (`src/lib/adminAccess/actions.ts`):** Follows the existing `moderator` (read + non-destructive writes) vs `admin` (deletes, destructive cancellations, bulk external comms) split, with `logAdminAction` audit logging.

---

## 4. Approaches Considered

### Approach 1 — Hybrid Firestore + Legacy MDX, with GitHub Actions Reminders *(Selected)*
- Portal-managed events live in server-only Firestore (`community_events` + `event_registrations`); the 24 legacy MDX files in `src/content/events/` remain untouched as read-only archive content.
- `getEvents()` / `getEventBySlug()` merge both sources (Firestore overrides MDX on slug match). `/events` and `/events/[event-slug]` use ISR (`revalidate = 60`) plus on-demand `revalidatePath` on admin writes.
- Reminders run via a shared idempotent runner (`src/lib/events/reminders.ts`) invoked every 30 minutes by GitHub Actions (`.github/workflows/webinar-reminders.yml`), matching the repo's 7 existing scheduled workflows, alongside manual trigger buttons in `/admin/events/manage/[id]`.
- **Trade-offs:** Zero new infra or deploy pipelines, zero regression risk to legacy archive/hackathon pages, fast to ship. Minor downsides: two event sources until legacy MDX is optionally migrated later, and ~5–15 min GitHub Actions cron jitter (acceptable for 24h / 1h / +30m emails).

### Approach 2 — Full Firestore Migration + GitHub Actions Reminders *(Not Selected)*
- Same Firestore/Resend/GH Actions design, plus a one-time migration of all 24 existing MDX events into Firestore and retiring `build-events-index.js`.
- **Why not selected:** Adds upfront migration and SEO/route verification across 24 existing pages (including dedicated hackathon routes) without accelerating the core webinar workflow. Can still be done later as an independent cleanup.

### Approach 3 — Hybrid Firestore + Legacy MDX, with Firebase Scheduled Functions *(Not Selected)*
- Same hybrid storage as Approach 1, but runs the reminder scheduler every 5 minutes inside `functions/src/index.ts` (Cloud Scheduler).
- **Why not selected:** `functions/` is currently unused boilerplate. Introducing it adds a separate deploy pipeline, Blaze/Cloud Scheduler configuration, and secret duplication in GCP for marginal timing precision gain. Because reminder logic lives in `src/lib/events/reminders.ts`, moving the trigger to Cloud Scheduler later is trivial if ever needed.

*(Also ruled out: committing MDX files from `/admin/events` via GitHub API, which requires a full Vercel build per edit/screenshot and doesn't fit serverless prod.)*

---

## 5. Data Model & Storage

### 5.1 Collection: `community_events/{eventId}` (Server-Only)

Document ID is an immutable auto-generated ID (so editing `slug` on a draft never breaks references). `slug` must be unique across `community_events` (checked on create/update) and validated against `/^[a-z0-9]+(?:-[a-z0-9]+)*$/`.

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `id` | `string` | Auto ID | Matches document ID |
| `slug` | `string` | Required, unique | URL path `/events/<slug>` |
| `title` | `string` | Required | Public event title |
| `description` | `string` | Required | 1–2 sentence summary for cards & SEO meta |
| `type` | `EventType` | Default `"webinar"` | `"webinar" \| "workshop" \| "tech-talk" \| "hackathon" \| "conference" \| "other"` |
| `status` | `CommunityEventStatus` | Default `"draft"` | `"draft" \| "published" \| "completed" \| "cancelled"` |
| `isVisible` | `boolean` | Default `true` | Controls public listing visibility when published/completed |
| `visibilityOrder` | `number` | Default `0` | Tie-breaker sort order |
| `startAt` | `Timestamp` | Required | UTC start timestamp |
| `endAt` | `Timestamp` | Required | UTC end timestamp (`startAt + durationMinutes`) |
| `timezone` | `string` | Required (e.g. `"Asia/Karachi"`) | Host/primary IANA timezone for emails & display |
| `durationMinutes` | `number` | Default `60` | Convenience duration field |
| `location` | `string \| null` | Default `"Online — Google Meet"` | Public display label (NEVER the raw Meet URL) |
| `speaker` | `string \| null` | Optional | Display string (backward-compatible with `EventContent`) |
| `speakers` | `EventSpeaker[]` | Default `[]` | `[{ name, role?, avatarUrl?, profileUrl? }]` (future-proofs speaker portal) |
| `speakerProposalId` | `string \| null` | Default `null` | Reserved for future speaker registration portal |
| `bannerImageUrl` | `string \| null` | Default `null` | Public Firebase Storage URL or external URL |
| `bannerStoragePath` | `string \| null` | Default `null` | Storage path when uploaded via portal (for cleanup on replace/delete) |
| `bodyMarkdown` | `string` | Default `""` | Event description & agenda (edited in `@uiw/react-md-editor`) |
| `recapSummaryMarkdown` | `string \| null` | Default `null` | Post-event summary (e.g., Google Meet AI summary) |
| `screenshots` | `EventScreenshot[]` | Default `[]` | `[{ id, url, storagePath, caption?, uploadedAt }]` |
| `recordingUrls` | `EventRecording[]` | Default `[]` | `[{ label, url }]` (e.g., YouTube, Facebook) |
| `meetLink` | `string \| null` | Default `null` | **PRIVATE** — stripped from all public payloads |
| `googleCalendarEventId` | `string \| null` | Default `null` | **PRIVATE** — linked canonical host Calendar event ID |
| `hostCalendarEmail` | `string \| null` | Default `null` | **PRIVATE** — canonical host calendar email used to create the event |
| `registrationEnabled` | `boolean` | Default `true` | Toggle native online registration on/off (keep `false` for in-person events in v1) |
| `registrationClosedAt` | `Timestamp \| null` | Default `null` | Optional manual close timestamp |
| `capacity` | `number \| null` | Default `100` | Max non-declined registrants; `null` = unlimited |
| `registrationCount` | `number` | Default `0` | Denormalized total registrations (updated via transaction) |
| `confirmedCount` | `number` | Default `0` | Denormalized `rsvpStatus === "confirmed"` count |
| `declinedCount` | `number` | Default `0` | Denormalized `rsvpStatus === "declined"` count |
| `attendedCount` | `number` | Default `0` | Denormalized `attended === true` count |
| `formSchema` | `unknown \| null` | Default `null` | Reserved for future custom registration questions |
| `audienceMeterPin` | `string \| null` | Default `null` | e.g., `"123456"` → resolves to `https://app.audiencemeter.pro/s/123456` |
| `audienceMeterUrl` | `string \| null` | Default `null` | Explicit override URL if full URL is pasted instead of PIN |
| `remindersEnabled` | `{ h24: boolean; h1: boolean; postEvent: boolean }` | Default `{ h24: true, h1: true, postEvent: true }` | Per-event automated email toggles |
| `remindersSent` | `{ h24At?: Timestamp \| null; h1At?: Timestamp \| null; postEventAt?: Timestamp \| null; recapAt?: Timestamp \| null; cancellationAt?: Timestamp \| null }` | Default `{}` | Last bulk send checkpoints |
| `createdBy` | `string` | Required | Staff UID |
| `updatedBy` | `string` | Required | Staff UID |
| `createdAt` | `Timestamp` | Required | Creation time |
| `updatedAt` | `Timestamp` | Required | Last edit time |

**Public projection rule:** Whenever a `community_events` doc is returned to public pages or public API routes, a single sanitizer helper (`toPublicEvent(doc)`) MUST strip `meetLink`, `googleCalendarEventId`, `hostCalendarEmail`, `bannerStoragePath`, `createdBy`, `updatedBy`, and `remindersSent`, and compute `spotsRemaining` (`capacity === null ? null : Math.max(0, capacity - (registrationCount - declinedCount))`).

### 5.2 Collection: `event_registrations/{registrationId}` (Server-Only)

Document ID is deterministic: `${eventId}_${sha256(normalizedEmail).slice(0, 16)}` where `normalizedEmail = email.trim().toLowerCase()`. This guarantees one registration per email per event atomically inside a Firestore transaction with zero race conditions.

| Field | Type | Notes |
|---|---|---|
| `id` | `string` | `${eventId}_${emailHash16}` |
| `eventId` | `string` | Foreign key to `community_events/{eventId}` |
| `eventSlug` | `string` | Snapshot of slug at registration (for quick diagnostics) |
| `name` | `string` | Registrant full name |
| `email` | `string` | Normalized lowercase email |
| `uid` | `string \| null` | Linked Firebase Auth UID if signed in (or matched by email via Auth lookup, best-effort) |
| `answers` | `{ speakerQuestion?: string; [key: string]: unknown }` | Extendable map; v1 populates `speakerQuestion` only |
| `rsvpStatus` | `"registered" \| "confirmed" \| "declined"` | Default `"registered"` |
| `rsvpUpdatedAt` | `Timestamp \| null` | Last RSVP update |
| `rsvpToken` | `string` | 32-byte `crypto.randomBytes(24).toString("base64url")` |
| `joinToken` | `string` | 32-byte `crypto.randomBytes(24).toString("base64url")` |
| `attended` | `boolean` | Default `false` |
| `firstJoinedAt` | `Timestamp \| null` | First verified join redirect timestamp |
| `lastJoinedAt` | `Timestamp \| null` | Most recent join redirect timestamp |
| `joinClickCount` | `number` | Default `0` |
| `emailsSent` | `{ confirmationAt?: Timestamp \| null; h24At?: Timestamp \| null; h1At?: Timestamp \| null; postEventAt?: Timestamp \| null; recapAt?: Timestamp \| null; cancellationAt?: Timestamp \| null }` | Per-registrant idempotency tracking |
| `registeredAt` | `Timestamp` | Initial signup time |
| `updatedAt` | `Timestamp` | Last update time |

### 5.3 Required Firestore Indexes (`firestore.indexes.json`)

Must be added in the same commit as the queries and verified with `npm run check:firestore-indexes`:
1. `community_events`: `(status ASC, isVisible ASC, startAt DESC)` — public event listing merge.
2. `community_events`: `(status ASC, startAt ASC)` — reminder cron scanning upcoming published events.
3. `community_events`: `(status ASC, endAt ASC)` — reminder cron scanning recently ended `published` or `completed` events for post-event feedback & auto-completion.
4. `event_registrations`: `(eventId ASC, registeredAt DESC)` — admin registrant list & CSV export.
5. `event_registrations`: `(eventId ASC, rsvpStatus ASC)` — filtering registrants for reminder blasts & status filters.
6. `event_registrations`: `(eventId ASC, attended ASC)` — targeting attendees for post-event AudienceMeter feedback.

Single-field lookups (`slug == ...`, `rsvpToken == ...`, `joinToken == ...`) use Firestore's automatic single-field indexes.

### 5.4 Security & Storage Rules

- **`firestore.rules`:** Add explicit server-only blocks:
  ```
  match /community_events/{eventId} { allow read, write: if false; }
  match /event_registrations/{registrationId} { allow read, write: if false; }
  ```
- **`storage.rules`:** Add public read / server-only client-write-denied block for uploaded event banners & screenshots (direct browser `PUT` uses server-minted v4 signed upload URLs, which bypass Storage rules):
  ```
  match /community-events/{eventId}/{fileName} {
    allow read: if true;
    allow write: if false;
  }
  ```
- **Media Upload API Contract (matching `student-id-upload-url/route.ts`):**
  1. `POST /api/admin/events/[id]/media/upload-url` (`events.update`): validates `kind: "banner" | "screenshot"`, `contentType` (`image/jpeg | image/png | image/webp | image/gif`), and `fileSizeBytes <= 10 * 1024 * 1024`. Generates `storagePath = community-events/{eventId}/{assetId}.{ext}` and returns a 10-minute v4 signed `PUT` URL (or `/api/dev/storage-upload?path=...` when `FIREBASE_STORAGE_EMULATOR_HOST` is active in dev).
  2. Browser `PUT`s each selected file directly to Firebase Storage with matching `Content-Type` (reusing existing `cors.json` PUT rules; zero file bytes pass through Vercel serverless).
  3. `POST /api/admin/events/[id]/media` (`events.update`): verifies the uploaded object exists in `storage`, constructs its public read URL, attaches it to `bannerImageUrl`/`bannerStoragePath` or appends to `screenshots[]`, and revalidates `/events` + `/events/${slug}`.
  4. `DELETE /api/admin/events/[id]/media` (`events.update`): removes the object from Storage (best-effort if already missing) and removes it from `screenshots[]` or clears the banner.

---

## 6. Core Flows & Behavior

### 6.1 Public Event Listing & Detail (`/events`, `/events/[event-slug]`)

- **Merging (`src/lib/content/contentProvider.ts`):**
  - `getEvents()` fetches visible `community_events` with `status in ["published", "completed", "cancelled"]` and `isVisible === true`, maps them through `toPublicEvent()` into an extended `EventContent` shape (adding optional `source: "firestore" | "mdx"`, `startAt`, `endAt`, `timezone`, `registrationEnabled`, `capacity`, `spotsRemaining`, `recapSummaryMarkdown`, `screenshots`, `recordingUrls`, `audienceMeterFeedbackUrl`), and merges them with `getLocalEvents()` (MDX).
  - If a Firestore event has the same `slug` as an MDX event, Firestore takes precedence.
  - Sorting remains `date DESC`, then `visibilityOrder DESC`.
  - If Firebase Admin fails to initialize (e.g., CI build without service account), `getEvents()` logs a warning and returns MDX events only.
- **Caching & Freshness:**
  - `/events/page.tsx` and `/events/[event-slug]/page.tsx` export `revalidate = 60` and `dynamicParams = true`.
  - Every admin mutation (`POST`/`PATCH`/`DELETE` on events, cancel, or media) calls `revalidatePath("/events")` and `revalidatePath(`/events/${slug}`)` so updates appear immediately.
  - Draft events (`status === "draft"`) return `404` publicly.
- **Event Detail Page States:**
  - **Upcoming / Live (`status === "published"` and `now <= endAt`):**
    - Displays event header (badges, title, date & time rendered in both the viewer's local timezone via client component and the event's primary timezone, speaker(s), banner image, spots remaining if capped).
    - Displays the **Registration Card** when `registrationEnabled` is true (unless `spotsRemaining === 0`, which shows *"Registration is full"*).
    - Form fields (v1): Name (required), Email (required), Optional "Question or topic you'd like covered" (`answers.speakerQuestion`, max 500 chars), plus a hidden honeypot input. If the visitor is signed into Firebase Auth, Name and Email auto-fill and their ID token is optionally attached so `uid` links automatically.
    - On submit (`POST /api/events/[slug]/register`):
      - Validates with Zod, checks honeypot (silently returns 200 without writing if tripped), applies lightweight IP rate limiting (e.g., max 10 registrations/IP/15 min — builder's call on implementation).
      - Runs a Firestore transaction on `community_events/{eventId}` and `event_registrations/{regId}`:
        - **New registration:** checks `status === "published"`, `registrationEnabled === true`, `now <= endAt`, and capacity (`capacity === null || (registrationCount - declinedCount) < capacity`). Writes registration doc with fresh `rsvpToken` and `joinToken`, increments `registrationCount`.
        - **Already registered (same normalized email):** does NOT create a duplicate and does NOT leak stored registration fields in the HTTP response; if the registrant had previously declined and capacity allows, flips `rsvpStatus` back to `"registered"` (decrementing `declinedCount`); resends their confirmation email (throttled to once per 5 minutes per email).
      - Sends confirmation email via Resend with `.ics` attachment (best-effort — registration still succeeds if Resend fails, and failure is logged).
      - Returns `{ ok: true, alreadyRegistered?: boolean, googleCalendarUrl, icsUrl }` so the UI shows an immediate confirmation card (*"You're registered! Check your inbox for your personal Google Meet join link"*) with "Add to Google Calendar" and "Download .ics" buttons.
  - **Completed (`status === "completed"` or `now > endAt`):**
    - Hides the registration form.
    - Renders **Post-Event Recap / Summary** (`recapSummaryMarkdown`, if present), **Event Highlights Gallery** (`screenshots`, if present), **Watch Recording** links (`recordingUrls`, if present), and a **"Share Session Feedback"** CTA button linking to the AudienceMeter session URL (if configured), followed by the original `bodyMarkdown`.
  - **Cancelled (`status === "cancelled"`):**
    - Shows prominent cancellation banner; hides registration form.

### 6.2 1-Click Email RSVP (`/events/[slug]/rsvp`)

- Email buttons link to:
  - Confirm: `/events/<slug>/rsvp?t=<rsvpToken>&choice=confirmed`
  - Decline: `/events/<slug>/rsvp?t=<rsvpToken>&choice=declined`
- **Bot-safe mutation flow (our engineering call):**
  - Loading the page via `GET` renders a lightweight client component that does **not** mutate Firestore on the server GET.
  - On client mount (`useEffect` — executed by real browsers, skipped by email link-prefetchers), it automatically calls `POST /api/events/[slug]/rsvp` with `{ token, choice }`.
  - The API looks up `event_registrations` by `rsvpToken` + verifies `eventSlug` matches, then atomically updates `rsvpStatus`, `rsvpUpdatedAt`, and the parent event's `confirmedCount` / `declinedCount` counters inside a Firestore transaction.
  - If a registrant previously declined and later clicks "Yes, I'm coming" before `endAt`, allow re-confirming even if at nominal capacity (they already held a registration).
  - The page displays confirmation feedback (*"You're confirmed! See you there."* + Add to Calendar link, or *"Thanks for letting us know—we've freed up your spot."*) plus a toggle button in case they want to switch their response.

### 6.3 Private Tracked Join Link (`/events/[slug]/join`)

- Confirmation and reminder emails link to `/events/<slug>/join?t=<joinToken>`.
- **Bot-safe attendance tracking flow (our engineering call):**
  - `GET /events/[slug]/join?t=<joinToken>` validates the token server-side (without mutating attendance!) and checks event state:
    - Invalid token → friendly error page with link to `/events/[slug]`.
    - Cancelled event → *"This webinar was cancelled."*
    - Missing `meetLink` → *"The meeting link hasn't been posted yet—check back closer to start time."*
    - Too early (`now < startAt - 30 min`) → Waiting room page showing countdown to start time, event details, and *"This join link opens 30 minutes before the webinar starts."*
    - Within join window (`now >= startAt - 30 min` and `now <= endAt + 120 min`) → Renders a brief *"Joining Google Meet..."* interstitial that immediately executes `POST /api/events/[slug]/join` `{ token }` on client mount:
      - Transactionally sets `attended = true`, `firstJoinedAt` (if null), `lastJoinedAt = now`, `joinClickCount += 1`, and increments `community_events.attendedCount` only on the `false → true` transition.
      - Returns `{ meetLink }`, and the client immediately redirects `window.location.replace(meetLink)` (with a visible fallback **"Open Google Meet"** button in case a browser blocks redirect).
    - After event (`now > endAt + 120 min`) → *"This webinar has ended"* with links to the recap page (`/events/[slug]`) and AudienceMeter feedback URL (if configured).

### 6.4 Google Calendar & Google Meet Integration (`src/lib/google-calendar.ts`)

- **Canonical Host Calendar Lookup:** Extract a shared `getAdminCalendarClient(adminEmail?)` helper targeting the single canonical host calendar (`process.env.ADMIN_EMAIL || "ahsan.ubitian@gmail.com"`, falling back to `isAdmin == true` profile). **Critical guard:** Restrict the 3rd fallback ("any `mentorship_profiles` doc with `googleCalendarConnected == true`") strictly to `NODE_ENV === "development"` + emulator mode so production can never silently book on a random community mentor's calendar.
- Add three helpers:
  - `createWebinarCalendarEvent({ eventId, title, description, startAt, endAt, timezone, speakerEmails? })` → creates a Google Calendar event on the canonical host's primary calendar with `conferenceData.createRequest` (`requestId: "webinar-" + eventId`, `conferenceSolutionKey: { type: "hangoutsMeet" }`), `attendees` containing **only** the host (+ optional explicit speaker emails if provided), `sendUpdates: "none"` (or `"all"` only if speaker emails were provided). Returns `{ eventId: calendarEventId, meetLink, hostCalendarEmail }`.
  - `updateWebinarCalendarEvent(calendarEventId, { title, description, startAt, endAt, timezone })` → patches the linked Calendar event when explicitly synced from admin.
  - `deleteWebinarCalendarEvent(calendarEventId)` → deletes the Calendar event when cancelling/deleting a webinar.
- **Manual fallback:** Admin portal always allows manually pasting or editing `meetLink` (for when Calendar isn't connected, or a guest speaker / moderator hosts on their own room).

### 6.5 Cancellation, Rescheduling, Email Cadence & Scheduled Reminders

- **Cancellation (`POST /api/admin/events/[id]/cancel`, `events.cancel` = `admin`):**
  - Dedicated admin-only endpoint for cancelling a `published` event. Accepts `{ deleteCalendarEvent: boolean, sendCancellationEmail: boolean, reason?: string }`.
  - Sets `status: "cancelled"`, `registrationEnabled: false`, optionally deletes the linked Google Calendar event via `deleteWebinarCalendarEvent`, and optionally emails all non-declined registrants (stamping `emailsSent.cancellationAt` and `remindersSent.cancellationAt`).
  - General `PATCH /api/admin/events/[id]` (`events.update`) rejects setting `status: "cancelled"` on a published event so moderators cannot bypass the admin cancellation guard.
- **Rescheduling (`PATCH /api/admin/events/[id]`):**
  - Updating `startAt`/`endAt` never surprise-emails registrants.
  - If `startAt` shifts by > 60 minutes on a `published` event, the server clears stale `remindersSent.h24At`/`h1At` on the event and `emailsSent.h24At`/`h1At` on its registrations (in Firestore batches) so future reminders fire cleanly on the updated schedule.
  - Admin explicitly clicks **"Sync changes to Google Calendar"** in the Meet panel (or checks *"Sync Calendar on save"*) to patch the linked Calendar event.
- **Email templates (`src/lib/events/email.ts`):** Branded for **Code with Ahsan Events** (distinct from the Mentorship email header/footer). Every template includes the event title, formatted date/time with timezone, and clean CTA buttons.
- **`.ics` generator (`src/lib/events/ics.ts`):** Pure, zero-dependency RFC 5545 generator producing valid `BEGIN:VCALENDAR` / `VEVENT` payloads with proper CRLF line folding and escaping:
  - Personalized `.ics` attached to the confirmation email puts the registrant's personal `/events/<slug>/join?t=<joinToken>` URL in `LOCATION` and `DESCRIPTION` (never the raw Meet URL).
  - Public `GET /api/events/[slug]/ics` downloads an `.ics` pointing to `/events/<slug>`.
- **Automated Reminder & Lifecycle Runner (`src/lib/events/reminders.ts` + `scripts/send-webinar-reminders.ts`):**
  - Triggered every 30 minutes via `.github/workflows/webinar-reminders.yml` (`cron: "*/30 * * * *"`, plus `workflow_dispatch`).
  - Performs four idempotent passes:
    1. **24h Reminder (`status == "published"`):** When `startAt` is between `now + 22h` and `now + 25h` AND `remindersEnabled.h24 === true` → fetches registrations with `rsvpStatus !== "declined"` and `!emailsSent.h24At` → sends via `sendEmailBatch` (with personalized 1-click RSVP + Join links) → stamps `emailsSent.h24At` and `remindersSent.h24At`.
    2. **1h Reminder (`status == "published"`):** When `startAt` is between `now + 15m` and `now + 90m` AND `remindersEnabled.h1 === true` → fetches registrations with `rsvpStatus !== "declined"` and `!emailsSent.h1At` → sends big "Starting soon — Join Webinar" email → stamps `emailsSent.h1At` and `remindersSent.h1At`.
    3. **Post-Event AudienceMeter Feedback (`status in ["published", "completed"]`):** When `endAt` is between `now - 6h` and `now - 30m` AND `remindersEnabled.postEvent === true` AND (`audienceMeterUrl` or `audienceMeterPin` is set) → fetches registrations with `attended === true` and `!emailsSent.postEventAt` → sends feedback email linking to `audienceMeterUrl || https://app.audiencemeter.pro/s/${audienceMeterPin}` → stamps `emailsSent.postEventAt` and `remindersSent.postEventAt`.
    4. **Auto-Complete (`status == "published"`):** When `now > endAt + 120m` (join window closed) → transitions `status` from `"published"` to `"completed"` so `/admin/events` filters stay accurate automatically.
  - Per-registration `emailsSent.*` timestamps guarantee retries never duplicate emails and late registrants (e.g., signing up 10h before start) naturally skip 24h and still receive the 1h reminder.
- **Manual Admin Email Triggers (`POST /api/admin/events/[id]/emails`, `events.emails.send` = `admin`):**
  - Admins can trigger on-demand: `h24`, `h1`, `postEvent` (feedback to attendees), or `recap` (summary + recording links to all non-declined registrants).
  - Uses the same per-registration `emailsSent.*` guard (optional `forceResend`, default `false`) and returns `{ sent, skipped, failed }`.

### 6.6 Core Team Admin Portal (`/admin/events`)

- **`/admin/events` (Overview):**
  - Top section: **Community Events & Webinars** table/cards from `community_events`, filterable by status (`All`, `Draft`, `Published`, `Completed`, `Cancelled`), showing date/time, funnel counts (`Reg / RSVP / Attended`), Meet status, and **"+ New Event"** button.
  - Bottom section: **Legacy Hackathon Winners** (preserves existing `ADMIN_EVENTS` from `src/app/admin/events/registry.ts` untouched, routing to existing `/admin/events/[eventId]`).
- **`/admin/events/new` & `/admin/events/manage/[id]` (3 Tabs):**
  1. **Details & Recap:**
     - Basic fields: Title, Slug (auto-generated from title on create, editable on draft), Type, Status (`draft` / `published` / `completed`), Start Date & Time, Duration (minutes), Timezone (IANA selector), Speaker(s), Banner image (signed-URL upload or external URL), Capacity (default 100, checkbox for Unlimited), Registration Open toggle (with helper note that native registration is for online/Meet events in v1).
     - **Google Meet panel:** Button **"Generate Google Meet & Calendar Event"** (uses canonical host calendar; shows generated Meet link with copy button + **"Sync changes to Calendar"** button when linked) + editable manual Meet link field.
     - **AudienceMeter panel:** Input for Session PIN (e.g. `123456`) or full URL, with live preview of resolved feedback link `https://app.audiencemeter.pro/s/<pin>` and a 1-click **"Open link"** button.
     - **Event Description:** Markdown editor (`@uiw/react-md-editor`).
     - **Post-Event Recap & Highlights:**
       - Separate Markdown editor for **Recap / Google Meet AI Summary** (`recapSummaryMarkdown`).
       - **Screenshots uploader:** Multi-file image uploader (direct browser `PUT` via signed upload URLs), thumbnail grid with editable captions, delete button, and a **"Copy Markdown"** / **"Insert into Recap"** button.
       - **Recording Links:** Dynamic list of `{ label, url }` (e.g., YouTube, LinkedIn).
     - **Danger Zone (admin-only):** **"Cancel Event"** modal (checkboxes for Calendar deletion & registrant cancellation email) and **"Delete Event"** confirmation.
  2. **Registrations & Attendance:**
     - KPI summary cards: Total Registered, Confirmed RSVP, Declined, Attended, Show-up Rate (`attended / (registered - declined)`).
     - Searchable, status-filterable table (Name, Email — masked when sidebar **Streamer Mode** is enabled, RSVP Status badge, Attended badge + `firstJoinedAt`, Speaker Question).
     - **"Export CSV"** button (downloads full attendee & attendance report with names, emails, RSVP status, join timestamp, click count, answers).
  3. **Emails & Reminders:**
     - Toggle switches for automated `24h`, `1h`, and `Post-Event Feedback` reminders.
     - Status table showing when each email type last ran and how many registrants received it.
     - Manual trigger buttons (admin-only): Send 24h Reminder, Send 1h Reminder, Send Feedback Email (to attendees), Send Recap & Recording Email (to all non-declined registrants), plus quick link to the Cancel Event modal—each showing a recipient count preview & confirmation dialog before sending.

### 6.7 Admin RBAC (`src/lib/adminAccess/actions.ts`)

| Action ID | Minimum Role | Scope |
|---|---|---|
| `events.read` | `moderator` | List & view `community_events` in `/admin/events` |
| `events.create` | `moderator` | Create new event drafts & publish |
| `events.update` | `moderator` | Edit event details, markdown, recap summary, upload/delete media, recording links, Meet link, registration toggle, mark `completed` |
| `events.registrations.read` | `moderator` | View registrations, attendance funnel, CSV export |
| `events.emails.send` | `admin` | Trigger manual bulk reminder / feedback / recap emails (matches `comms.emailBlast` policy) |
| `events.cancel` | `admin` | Cancel a published event (with optional Calendar delete + cancellation email) |
| `events.delete` | `admin` | Permanently delete an event (and its registrations / Storage media / Calendar event) |

All write endpoints call `logAdminAction(...)`. Update `AdminSidebar.tsx` so the `Events` nav link checks `events.read` (keeping `events.winners.read` intact for existing hackathon winners endpoints).

---

## 7. Calls Made During Design (For User Review)

1. **Bot-safe RSVP & Join pages:** `/rsvp` and `/join` execute a lightweight client-side `POST` on mount (rather than mutating Firestore on `GET`) so email security scanners cannot accidentally decline RSVPs or inflate attendance counts.
2. **Join window guard:** `/join` opens 30 minutes before `startAt` and stays open until 2 hours after `endAt`; clicks before that show a countdown waiting room so early link-checks don't pollute attendance stats.
3. **Direct-to-Storage signed upload URLs:** Banner & multi-file screenshot uploads use the repo's existing v4 signed upload URL pattern (`student-id-upload-url` + `/api/dev/storage-upload` + `cors.json`) so 10 MB uploads never hit Vercel's 4.5 MB request-body cap.
4. **Explicit Cancellation & Rescheduling:** Cancelling a published event is an `admin`-only modal action (`POST /api/admin/events/[id]/cancel`) with checkboxes for Calendar deletion and cancellation emails; rescheduling `startAt` by >1 hour resets stale `h24`/`h1` reminder flags without sending surprise emails, and Calendar patching is an explicit sync action.
5. **Post-event cron & auto-completion:** The feedback cron queries `status in ["published", "completed"]` so manually marking an event `completed` right after wrap-up never skips AudienceMeter feedback emails, and auto-transitions `published → completed` once `now > endAt + 120m`.
6. **AudienceMeter link preview (no cross-service API verify in v1):** Instead of adding a proxy/CORS call to AudienceMeter's backend, admin shows the live resolved `https://app.audiencemeter.pro/s/<pin>` link with an "Open link" button to test in one click.
7. **Route disambiguation in `/admin/events`:** Portal-managed events live under `/admin/events/manage/[id]` (and `/admin/events/new`) so existing hackathon winners routes `/admin/events/[eventId]` remain 100% untouched.
8. **Re-registering after declining:** If someone who declined registers again with the same email (and capacity allows), their status resets to `"registered"` and a fresh confirmation email is sent rather than blocking them as a duplicate.

---

## 8. Left to the Builder

- Exact Tailwind/DaisyUI component styling, responsive breakpoints, and markdown editor theme/toolbar configuration.
- Concrete Zod validation schemas for API request payloads and error message phrasing.
- Rate-limiter implementation details for `POST /api/events/[slug]/register`.
- Exact email HTML/CSS markup (styled consistently with Code with Ahsan Events branding).
- Unit & integration test suite structure (Vitest tests for `.ics` generation, token/bot-safe RSVP & join transitions, capacity transaction edge cases, reminder window & reschedule idempotency, RBAC matrix updates in `admin-access-matrix.test.ts`, and Firestore rules tests).
