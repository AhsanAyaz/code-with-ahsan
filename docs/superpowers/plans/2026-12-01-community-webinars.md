# Community Webinars, Registrations & Event Portal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build native online webinar management, open registration with 1-click RSVP, private Google Meet rooms with bot-safe attendance tracking, automated/manual Resend reminders, AudienceMeter feedback linking, and a core-team Markdown + recap portal in `/admin/events`.

**Architecture:** Portal-managed events and registrations live in two new server-only Firestore collections (`community_events`, `event_registrations`) so PII, tokens, and private Meet URLs never touch the publicly readable `events/{eventId}` hackathon winners collection. Public `/events` and `/events/[event-slug]` merge Firestore events with the 24 untouched legacy MDX files via `contentProvider.ts` using ISR + on-demand `revalidatePath`; banner/screenshot uploads use direct-to-Storage v4 signed URLs; scheduled reminders and post-event auto-completion run via a shared idempotent runner invoked every 30 minutes by GitHub Actions.

**Tech Stack:** Next.js 16 (App Router, ISR), React 19, TypeScript, Tailwind/DaisyUI, Firebase Admin SDK (Firestore + Storage), `googleapis` (Google Calendar v3 + Meet), Resend (`sendEmail`, `sendEmailBatch`), `@uiw/react-md-editor`, Zod v4, Vitest, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-01-community-webinars-design.md`

## Global Constraints

- **Server-only Firestore collections:** `community_events` and `event_registrations` MUST have `allow read, write: if false;` in `firestore.rules`. Never write webinar data or registrations under `events/{eventId}`.
- **Composite indexes ship in the same commit:** Every composite Firestore query must have its index appended (never re-sorted) to `firestore.indexes.json` and pass `npm run check:firestore-indexes`.
- **Private fields never leak publicly:** `meetLink`, `googleCalendarEventId`, `hostCalendarEmail`, `bannerStoragePath`, `createdBy`, `updatedBy`, and `remindersSent` must be stripped by `toPublicEvent()` on every public page/API response, public `.ics`, and email where applicable (raw `meetLink` is ONLY returned by `POST /api/events/[slug]/join` inside the join window).
- **Canonical host calendar only in prod:** `getAdminCalendarClient()` must restrict the "any connected `mentorship_profiles`" fallback to `NODE_ENV === "development"` + emulator mode only.
- **Direct-to-Storage uploads:** Image uploads (max 10 MB, `image/jpeg | image/png | image/webp | image/gif`) must use two-step v4 signed `PUT` URLs (with `/api/dev/storage-upload` fallback when `FIREBASE_STORAGE_EMULATOR_HOST` is set), never proxying file bytes through Next.js API routes.
- **Online/Meet events only for native registration in v1:** In-person events can be managed and recapped in `/admin/events` with `registrationEnabled: false`.
- **Admin RBAC & Audit:** All `/api/admin/events/**` endpoints enforce `requireAdminAccess(req, action)` and call `logAdminAction(...)` on mutations; mutating routes also call `revalidatePath("/events")` and `revalidatePath(`/events/${slug}`)`.
- **Existing routes untouched:** Legacy 24 MDX events (`src/content/events/`) and hackathon winners routes (`/admin/events/[eventId]`, `src/app/admin/events/registry.ts`) must continue working without regression.

## Review Focus

1. **Email-scanner `GET` prefetch on `/rsvp` and `/join`:** Bare `GET` requests must never mutate Firestore (`rsvpStatus`, `attended`, `joinClickCount`); only `POST` from the hydrated client performs state changes. *(Pinned in Task 5)*
2. **CSV formula injection via registrant Name or Speaker Question:** Values starting with `=`, `+`, `-`, `@`, `\t`, or `\r` must be neutralized in CSV exports so Excel/Sheets cannot execute formulas. *(Pinned in Task 1 & Task 7)*
3. **Case/whitespace email variants & last-seat capacity race:** Registering `" User@Example.com "` after `"user@example.com"` must resolve to the same deterministic doc ID, never double-increment `registrationCount`, and never exceed `capacity`. *(Pinned in Task 1 & Task 5)*
4. **Rescheduling past-reminded events & moderator cancellation bypass:** Shifting `startAt` by >60 minutes on a published event must clear stale `h24At`/`h1At` checkpoints on the event and registrations, while `PATCH` must reject `status: "cancelled"` on a published event so cancellation always goes through the `admin`-only cancel endpoint. *(Pinned in Task 7)*
5. **Missing Admin SDK credentials at `next build` or building composite index at deploy:** `getEvents()` and `getEventBySlug()` must degrade gracefully to MDX-only (or unordered query + in-memory sort with a warning) instead of breaking builds or 500ing `/events`. *(Pinned in Task 4)*

---

### Task 1: Shared Domain Types, Sanitizers, RBAC Actions, Rules & Firestore Indexes

**Files:**
- Create: `src/types/communityEvents.ts`
- Modify: `src/types/content.ts:81-99`
- Modify: `src/lib/adminAccess/actions.ts:94-100`
- Modify: `src/lib/adminAccess/labels.ts:73-92`
- Modify: `src/components/admin/AdminSidebar.tsx:31-39`
- Modify: `firestore.rules:312-324`
- Modify: `storage.rules:34-40`
- Modify: `firestore.indexes.json` (append 6 composite indexes at end of `"indexes"`)
- Test: `src/types/__tests__/communityEvents.test.ts`
- Modify Test: `src/lib/adminAccess/actions.test.ts:13-22`
- Modify Test: `src/__tests__/security-rules/firestore.test.ts`

**Interfaces:**
- Consumes: `EventType`, `EventStatus` from `src/types/content.ts`; `ADMIN_ACTIONS` from `src/lib/adminAccess/actions.ts`.
- Produces (from `src/types/communityEvents.ts`):
  - Types: `CommunityEventStatus` (`"draft" | "published" | "completed" | "cancelled"`), `RsvpStatus` (`"registered" | "confirmed" | "declined"`), `WebinarEmailKind` (`"h24" | "h1" | "postEvent" | "recap" | "cancellation"`), `EventSpeaker`, `EventScreenshot`, `EventRecording`, `CommunityEventDoc`, `PublicCommunityEvent`, `EventRegistrationDoc`, `EventFunnelStats`
  - Zod schemas: `CreateEventSchema`, `UpdateEventSchema`, `RegisterPayloadSchema`, `RsvpPayloadSchema`, `JoinPayloadSchema`, `CancelEventSchema`, `ManualEmailSchema`, `MediaUploadUrlSchema`, `FinalizeMediaSchema`
  - Pure helpers:
    - `normalizeEmail(email: string): string`
    - `registrationDocId(eventId: string, email: string): string` (`${eventId}_${sha256(normalizedEmail).slice(0, 16)}`)
    - `slugifyTitle(title: string): string`
    - `resolveAudienceMeterUrl(pin?: string | null, url?: string | null): string | null`
    - `toPublicEvent(doc: CommunityEventDoc): PublicCommunityEvent`
    - `computeSpotsRemaining(capacity: number | null, registrationCount: number, declinedCount: number): number | null`
    - `escapeCsvCell(value: unknown): string`
  - RBAC actions in `ADMIN_ACTIONS`: `"events.read"` (`moderator`), `"events.create"` (`moderator`), `"events.update"` (`moderator`), `"events.registrations.read"` (`moderator`), `"events.emails.send"` (`admin`), `"events.cancel"` (`admin`), `"events.delete"` (`admin`).

- [ ] **Step 1: Write failing unit tests for `communityEvents` helpers and new RBAC actions**

In `src/types/__tests__/communityEvents.test.ts`:
- `registrationDocId` normalizes case and surrounding whitespace to the same deterministic `${eventId}_${hex16}` ID.
- `toPublicEvent` strips `meetLink`, `googleCalendarEventId`, `hostCalendarEmail`, `bannerStoragePath`, `createdBy`, `updatedBy`, `remindersSent`, and computes `spotsRemaining` (`capacity: 100, registrationCount: 12, declinedCount: 2` → `90`; `capacity: null` → `null`; over-subscribed floors at `0`).
- `resolveAudienceMeterUrl` returns explicit `url` when both are provided, `https://app.audiencemeter.pro/s/123456` when only `pin: " 123456 "` is provided, and `null` when both are empty.
- `escapeCsvCell` neutralizes formula-injection prefixes (`=HYPERLINK(...)`, `+1`, `-2`, `@SUM`, `\t=1`, `\r=1`) with a leading `'` and properly quotes commas/quotes/newlines.
- `CreateEventSchema` validates slug regex `/^[a-z0-9]+(?:-[a-z0-9]+)*$/`, defaults `type: "webinar"`, `capacity: 100`, `durationMinutes: 60`, `registrationEnabled: true`.

In `src/lib/adminAccess/actions.test.ts`, pin `"events.read"`, `"events.create"`, `"events.update"`, `"events.registrations.read"` to `"moderator"`, and `"events.emails.send"`, `"events.cancel"`, `"events.delete"` to `"admin"`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/types/__tests__/communityEvents.test.ts src/lib/adminAccess/actions.test.ts`
Expected: FAIL (missing `src/types/communityEvents.ts` and missing `events.*` actions).

- [ ] **Step 3: Implement types, schemas, helpers, RBAC, rules, and composite indexes**

- Create `src/types/communityEvents.ts` implementing all types, Zod schemas, and helpers matching the Interfaces block and Spec §5.1–§5.2. Accept both Firestore `Timestamp` and ISO strings in `toPublicEvent` (serializing timestamps to ISO strings on `PublicCommunityEvent`).
- Extend `EventContent` in `src/types/content.ts` with optional fields: `source?: "firestore" | "mdx"`, `startAt?: string | null`, `endAt?: string | null`, `timezone?: string | null`, `registrationEnabled?: boolean`, `capacity?: number | null`, `spotsRemaining?: number | null`, `recapSummaryMarkdown?: string | null`, `screenshots?: EventScreenshot[]`, `recordingUrls?: EventRecording[]`, `audienceMeterFeedbackUrl?: string | null`.
- Add the 7 `events.*` actions to `src/lib/adminAccess/actions.ts`, add `case "community_event": return \`/admin/events/manage/${id}\`;` in `src/lib/adminAccess/labels.ts`, and update `ADMIN_NAV`'s `Events` item in `src/components/admin/AdminSidebar.tsx` to `action: "events.read"` (updating `isActive` so `/admin/events`, `/admin/events/new`, and `/admin/events/manage/*` highlight `Events` while `/admin/events/email` continues matching `Email Blasts`).
- Update `firestore.rules` with server-only `community_events/{eventId}` and `event_registrations/{registrationId}` (`allow read, write: if false;`), and add client-SDK denial tests (unauthenticated, mentor, and admin all denied) to `src/__tests__/security-rules/firestore.test.ts`.
- Update `storage.rules` with `match /community-events/{eventId}/{fileName} { allow read: if true; allow write: if false; }`.
- Append the 6 composite indexes from Spec §5.3 to the end of `"indexes"` in `firestore.indexes.json` without re-sorting existing entries.

- [ ] **Step 4: Verify unit tests and index checker pass**

Run: `npx vitest run src/types/__tests__/communityEvents.test.ts src/lib/adminAccess/actions.test.ts && npm run check:firestore-indexes`
Expected: All tests PASS and `check:firestore-indexes` exits 0.

- [ ] **Step 5: Commit**

```bash
git add src/types/communityEvents.ts src/types/content.ts src/types/__tests__/communityEvents.test.ts src/lib/adminAccess/actions.ts src/lib/adminAccess/actions.test.ts src/lib/adminAccess/labels.ts src/components/admin/AdminSidebar.tsx firestore.rules storage.rules firestore.indexes.json src/__tests__/security-rules/firestore.test.ts
git commit -m "feat(events): add community webinar types, RBAC actions, rules, and indexes"
```

---

### Task 2: RFC 5545 `.ics` Generator & Branded Event Email Templates

**Files:**
- Create: `src/lib/events/ics.ts`
- Create: `src/lib/events/email.ts`
- Test: `src/lib/events/__tests__/ics.test.ts`
- Test: `src/lib/events/__tests__/email.test.ts`

**Interfaces:**
- Consumes: `CommunityEventDoc`, `EventRegistrationDoc`, `resolveAudienceMeterUrl` from `src/types/communityEvents.ts`; `sendEmail`, `sendEmailBatch`, `BatchEmailResult` from `src/lib/email.ts`.
- Produces:
  - From `src/lib/events/ics.ts`:
    - `generateEventIcs(params: { uid: string; title: string; description: string; startAt: Date; endAt: Date; locationUrl: string; organizerEmail?: string; method?: "REQUEST" | "CANCEL" }): string`
    - `buildGoogleCalendarUrl(params: { title: string; description: string; startAt: Date; endAt: Date; locationUrl: string }): string`
  - From `src/lib/events/email.ts`:
    - `sendEventConfirmationEmail(event: CommunityEventDoc, registration: EventRegistrationDoc): Promise<boolean>`
    - `sendEventReminder24hBatch(event: CommunityEventDoc, registrations: EventRegistrationDoc[]): Promise<BatchEmailResult[]>`
    - `sendEventReminder1hBatch(event: CommunityEventDoc, registrations: EventRegistrationDoc[]): Promise<BatchEmailResult[]>`
    - `sendEventFeedbackBatch(event: CommunityEventDoc, registrations: EventRegistrationDoc[]): Promise<BatchEmailResult[]>`
    - `sendEventRecapBatch(event: CommunityEventDoc, registrations: EventRegistrationDoc[]): Promise<BatchEmailResult[]>`
    - `sendEventCancellationBatch(event: CommunityEventDoc, registrations: EventRegistrationDoc[], reason?: string): Promise<BatchEmailResult[]>`

- [ ] **Step 1: Write failing tests for `.ics` generation and event emails**

In `src/lib/events/__tests__/ics.test.ts`:
- `generateEventIcs` outputs valid CRLF-delimited `BEGIN:VCALENDAR` / `BEGIN:VEVENT`, UTC `DTSTART`/`DTEND` (`YYYYMMDDTHHMMSSZ`), escapes commas/semicolons/backslashes/newlines, folds lines longer than 75 octets with `\r\n `, and places `locationUrl` in `LOCATION` and `URL`.
- `buildGoogleCalendarUrl` returns a `https://calendar.google.com/calendar/render?action=TEMPLATE&...` URL with UTC dates and encoded title/details/location.

In `src/lib/events/__tests__/email.test.ts` (mocking `@/lib/email`):
- `sendEventConfirmationEmail` attaches a base64 `.ics` whose decoded content contains the personal `/events/<slug>/join?t=<joinToken>` link and NEVER contains `event.meetLink`; HTML includes 1-click RSVP links (`/events/<slug>/rsvp?t=<rsvpToken>&choice=confirmed` and `declined`), uses Code with Ahsan Events branding (NOT "Mentorship"), and escapes HTML in `registration.name` and `event.title`.
- `sendEventReminder24hBatch` includes prominent RSVP confirm/decline links and personal join link.
- `sendEventReminder1hBatch` includes the personal join link and never leaks `event.meetLink`.
- `sendEventFeedbackBatch` includes the resolved AudienceMeter URL (`https://app.audiencemeter.pro/s/<pin>` or `audienceMeterUrl`) and returns `[]` if neither is configured.
- `sendEventRecapBatch` includes recording links and a link to `/events/<slug>`.
- `sendEventCancellationBatch` includes the optional cancellation reason (HTML-escaped).

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/lib/events/__tests__/ics.test.ts src/lib/events/__tests__/email.test.ts`
Expected: FAIL (modules do not exist).

- [ ] **Step 3: Implement `src/lib/events/ics.ts` and `src/lib/events/email.ts`**

- Implement pure RFC 5545 `.ics` generation with 75-octet CRLF folding and `buildGoogleCalendarUrl` in `src/lib/events/ics.ts`.
- Implement Code with Ahsan Events HTML email wrapper (using `escapeHtml` from `src/lib/email-blast/escapeHtml.ts` and `date-fns-tz` `formatInTimeZone` to format event start time in `event.timezone`) and all 6 send functions in `src/lib/events/email.ts`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/lib/events/__tests__/ics.test.ts src/lib/events/__tests__/email.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/events/ics.ts src/lib/events/email.ts src/lib/events/__tests__/ics.test.ts src/lib/events/__tests__/email.test.ts
git commit -m "feat(events): add RFC 5545 ICS generator and branded webinar email templates"
```

---

### Task 3: Canonical Host Google Calendar & Meet Helpers

**Files:**
- Modify: `src/lib/google-calendar.ts:243-377`
- Test: `src/lib/__tests__/google-calendar-webinars.test.ts`

**Interfaces:**
- Consumes: Existing `getMentorCalendarClient`, `google`, `db` in `src/lib/google-calendar.ts`.
- Produces (exported from `src/lib/google-calendar.ts`):
  - `getAdminCalendarClient(adminEmail?: string): Promise<{ authClient: OAuth2Client; hostCalendarEmail: string } | null>`
  - `createWebinarCalendarEvent(input: { eventId: string; title: string; description: string; startAt: Date; endAt: Date; timezone: string; speakerEmails?: string[] }, adminEmail?: string): Promise<{ calendarEventId: string | null; meetLink: string | null; hostCalendarEmail: string | null }>`
  - `updateWebinarCalendarEvent(calendarEventId: string, input: { title: string; description: string; startAt: Date; endAt: Date; timezone: string }, adminEmail?: string): Promise<boolean>`
  - `deleteWebinarCalendarEvent(calendarEventId: string, adminEmail?: string): Promise<boolean>`

- [ ] **Step 1: Write failing tests for canonical host lookup and webinar Calendar/Meet helpers**

In `src/lib/__tests__/google-calendar-webinars.test.ts` (mocking `googleapis` and `@/lib/firebaseAdmin`):
- In `NODE_ENV = "production"`, when neither `ADMIN_EMAIL` nor `isAdmin == true` has a connected calendar, `getAdminCalendarClient` returns `null` and does NOT query or fall back to arbitrary `googleCalendarConnected == true` mentor profiles.
- In `NODE_ENV = "development"` with `FIRESTORE_EMULATOR_HOST` set, the 3rd fallback is allowed.
- `createWebinarCalendarEvent` calls `calendar.events.insert` with `conferenceDataVersion: 1`, `conferenceSolutionKey: { type: "hangoutsMeet" }`, `requestId: "webinar-" + eventId`, `attendees` containing only the host (plus `speakerEmails` if supplied, never webinar registrants), `sendUpdates: "none"` when no `speakerEmails` (or `"all"` when `speakerEmails` are non-empty), and returns `{ calendarEventId, meetLink, hostCalendarEmail }`.
- `updateWebinarCalendarEvent` calls `calendar.events.patch` and returns `true`; returns `false` when calendar is disconnected.
- `deleteWebinarCalendarEvent` calls `calendar.events.delete` with `sendUpdates: "none"` and treats 404/410 (already deleted) as success (`true`).

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/lib/__tests__/google-calendar-webinars.test.ts`
Expected: FAIL (helpers not exported).

- [ ] **Step 3: Refactor `getAdminCalendarClient` and implement the 3 webinar helpers in `src/lib/google-calendar.ts`**

- Extract `getAdminCalendarClient(adminEmail = process.env.ADMIN_EMAIL || "ahsan.ubitian@gmail.com")` and reuse it in `createConsultingCalendarEvent` as well as the new webinar helpers.
- Guard the 3rd fallback with `process.env.NODE_ENV === "development" && !!process.env.FIRESTORE_EMULATOR_HOST`.
- Implement `createWebinarCalendarEvent`, `updateWebinarCalendarEvent`, and `deleteWebinarCalendarEvent`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/lib/__tests__/google-calendar-webinars.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/google-calendar.ts src/lib/__tests__/google-calendar-webinars.test.ts
git commit -m "feat(events): add canonical host Google Calendar and Meet helpers for webinars"
```

---

### Task 4: Merged Event Store (`contentProvider.ts`), Public Pages & Public `.ics` Route

**Files:**
- Create: `src/lib/events/store.ts`
- Modify: `src/lib/content/contentProvider.ts:192-198`
- Modify: `src/components/events/eventUtils.ts:1-33`
- Modify: `src/components/events/EventCard.tsx:18-56`
- Modify: `src/app/events/page.tsx:1-30`
- Modify: `src/app/events/[event-slug]/page.tsx:1-84`
- Create: `src/components/events/EventLocalTime.tsx`
- Create: `src/app/api/events/[slug]/ics/route.ts`
- Test: `src/lib/events/__tests__/store.test.ts`

**Interfaces:**
- Consumes: `CommunityEventDoc`, `PublicCommunityEvent`, `toPublicEvent` from `src/types/communityEvents.ts`; `generateEventIcs` from `src/lib/events/ics.ts`; `getLocalEvents`, `getLocalEventBySlug` from `src/lib/content/localContent.ts`.
- Produces:
  - From `src/lib/events/store.ts`:
    - `getPublicFirestoreEvents(): Promise<PublicCommunityEvent[]>`
    - `getPublicFirestoreEventBySlug(slug: string): Promise<PublicCommunityEvent | null>`
    - `publicCommunityEventToEventContent(ev: PublicCommunityEvent): EventContent`
    - `isSlugTakenByMdx(slug: string): boolean`
  - Updated `getEvents()` and `getEventBySlug(slug)` in `src/lib/content/contentProvider.ts` returning merged Firestore + MDX `EventContent[]` / `EventContent | null`.
  - `GET /api/events/[slug]/ics` returning `text/calendar; charset=utf-8`.

- [ ] **Step 1: Write failing tests for merged event store, fail-open behavior, and time-aware status**

In `src/lib/events/__tests__/store.test.ts`:
- `getPublicFirestoreEvents` excludes `draft` and `isVisible === false` docs and strips all private fields (`meetLink`, `googleCalendarEventId`, `hostCalendarEmail`).
- Building-index resilience: when `.orderBy("startAt", "desc")` throws `FAILED_PRECONDITION`, `getPublicFirestoreEvents` falls back to unordered query + in-memory `startAt` descending sort and logs a warning.
- Build-time safety: when Firestore Admin throws a credential error, `getEvents()` logs a warning and returns legacy MDX events instead of throwing.
- Slug override: when a published Firestore event shares a `slug` with a legacy MDX event, `getEvents()` and `getEventBySlug(slug)` return the Firestore event (no duplicate cards).
- `getEventDisplayStatus` in `eventUtils.ts`: uses exact `startAt`/`endAt` timestamps when present (returning `"completed"` right after `endAt`, `"happening today"` when live or same-day before `endAt`, `"upcoming"` before start day) while preserving existing date-only behavior for MDX events without `startAt`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/lib/events/__tests__/store.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement merged event store, time-aware status, public pages, and `/api/events/[slug]/ics`**

- Create `src/lib/events/store.ts` querying `community_events` (`where("status", "in", ["published", "completed", "cancelled"]).where("isVisible", "==", true).orderBy("startAt", "desc")`) with building-index fallback and build-time fail-open.
- Update `src/lib/content/contentProvider.ts` (`getEvents`, `getEventBySlug`) to merge Firestore + MDX and sort by `date DESC`, then `visibilityOrder DESC`.
- Update `src/components/events/eventUtils.ts` for timestamp-aware status, and create `src/components/events/EventLocalTime.tsx` (`"use client"`) to display formatted start/end time in both the viewer's browser timezone and `event.timezone`.
- Update `src/app/events/page.tsx` (`export const revalidate = 60;`) and `src/app/events/[event-slug]/page.tsx` (`export const revalidate = 60; export const dynamicParams = true;`):
  - Keep `generateStaticParams` returning MDX slugs (with `dynamicParams = true`, Firestore slugs render on demand and cache via ISR).
  - Render banner image, `EventLocalTime`, spots remaining badge, cancelled alert, and—when completed—Post-Event Recap (`recapSummaryMarkdown`), Screenshots Gallery (`screenshots`), Watch Recording links (`recordingUrls`), and "Share Session Feedback" CTA (`audienceMeterFeedbackUrl`).
  - Leave a clear mount point for `<WebinarRegistrationCard />` (wired in Task 5).
- Create `src/app/api/events/[slug]/ics/route.ts` returning an `.ics` download pointing to `/events/${slug}` (404 for drafts/unknown slugs).

- [ ] **Step 4: Run tests and Firestore index checker**

Run: `npx vitest run src/lib/events/__tests__/store.test.ts && npm run check:firestore-indexes`
Expected: PASS and `check:firestore-indexes` exits 0.

- [ ] **Step 5: Commit**

```bash
git add src/lib/events/store.ts src/lib/content/contentProvider.ts src/components/events/eventUtils.ts src/components/events/EventCard.tsx src/components/events/EventLocalTime.tsx src/app/events/page.tsx src/app/events/[event-slug]/page.tsx src/app/api/events/[slug]/ics/route.ts src/lib/events/__tests__/store.test.ts
git commit -m "feat(events): merge Firestore webinars with MDX archive and add public recap UI"
```

---

### Task 5: Public Registration, 1-Click Bot-Safe RSVP & Private Tracked Join Flows

**Files:**
- Create: `src/lib/events/rateLimit.ts`
- Create: `src/app/api/events/[slug]/register/route.ts`
- Create: `src/app/api/events/[slug]/rsvp/route.ts`
- Create: `src/app/api/events/[slug]/join/route.ts`
- Create: `src/components/events/WebinarRegistrationCard.tsx`
- Modify: `src/app/events/[event-slug]/page.tsx` (mount `WebinarRegistrationCard`)
- Create: `src/app/events/[event-slug]/rsvp/page.tsx`
- Create: `src/app/events/[event-slug]/rsvp/RsvpClient.tsx`
- Create: `src/app/events/[event-slug]/join/page.tsx`
- Create: `src/app/events/[event-slug]/join/JoinClient.tsx`
- Test: `src/app/api/events/__tests__/register-rsvp-join.test.ts`

**Interfaces:**
- Consumes: Schemas & `registrationDocId` from `src/types/communityEvents.ts`; `sendEventConfirmationEmail` from `src/lib/events/email.ts`; `buildGoogleCalendarUrl` from `src/lib/events/ics.ts`; `verifyAuth` from `src/lib/auth.ts`.
- Produces:
  - `POST /api/events/[slug]/register` → `{ ok: true, alreadyRegistered: boolean, googleCalendarUrl: string, icsUrl: string }` (409 when full, 404 when draft/disabled/ended, 429 on IP limit)
  - `POST /api/events/[slug]/rsvp` (`{ token, choice: "confirmed" | "declined" }`) → `{ ok: true, rsvpStatus, eventTitle, startAt, timezone, googleCalendarUrl }`
  - `POST /api/events/[slug]/join` (`{ token }`) → `{ ok: true, meetLink: string }` (403 outside `[startAt - 30m, endAt + 120m]`, 410 if cancelled, 404 if invalid token or missing `meetLink`)
  - Bot-safe SSR pages `/events/[event-slug]/rsvp` and `/events/[event-slug]/join` (zero Firestore writes on `GET`).

- [ ] **Step 1: Write failing tests for Register, RSVP, and Join routes (including Review Focus #1 & #3)**

In `src/app/api/events/__tests__/register-rsvp-join.test.ts`:
- **Registration happy path:** Creates deterministic doc `${eventId}_${emailHash16}` with 32-char `rsvpToken`/`joinToken`, increments `registrationCount`, links `uid` when optional Bearer token is valid, calls `sendEventConfirmationEmail`, and does NOT return `meetLink` or tokens in HTTP JSON.
- **Honeypot:** Non-empty `website` honeypot field returns `200 { ok: true }` with zero Firestore writes and zero emails.
- **Capacity & case/whitespace dedupe (Review Focus #3):** When `capacity: 2, registrationCount: 2, declinedCount: 0`, a new email returns `409`; re-submitting `" User@Example.com "` for an already-registered `"user@example.com"` returns `200 { ok: true, alreadyRegistered: true }` without incrementing `registrationCount` and throttles resend to once per 5 minutes.
- **Re-register after declining:** Previously declined registrant re-submitting when a spot is open resets `rsvpStatus` to `"registered"`, decrements `declinedCount`, and resends confirmation.
- **Bot-safe RSVP (Review Focus #1):** `POST /api/events/[slug]/rsvp` transitions `registered → confirmed` (`confirmedCount +1`), `confirmed → declined` (`confirmedCount -1, declinedCount +1`), idempotent repeat `confirmed → confirmed` leaves counters unchanged, and previously declined user can re-confirm before `endAt`; mismatched `eventSlug` returns `404`.
- **Bot-safe Join & window guard (Review Focus #1):**
  - Before `startAt - 30m` returns `403` with `{ code: "TOO_EARLY" }` and does NOT mutate `attended`.
  - Inside `[startAt - 30m, endAt + 120m]` sets `attended: true`, `firstJoinedAt`, `lastJoinedAt`, `joinClickCount: 1`, increments `attendedCount` by 1, and returns `{ ok: true, meetLink }`.
  - Second click inside window increments `joinClickCount` to `2`, updates `lastJoinedAt`, preserves `firstJoinedAt`, and does NOT re-increment `attendedCount`.
  - After `endAt + 120m` returns `410` with `{ code: "ENDED" }`.
- Also verify `rsvp/page.tsx` and `join/page.tsx` server components never call `.update()`/`.set()`/`runTransaction()` on `GET`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/app/api/events/__tests__/register-rsvp-join.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement rate limiter, 3 API routes, registration card, and bot-safe RSVP/Join pages**

- Create `src/lib/events/rateLimit.ts` (sliding-window per-IP limiter: 10 requests per 15 min, with `resetRateLimitForTests()`).
- Implement `POST /api/events/[slug]/register`, `POST /api/events/[slug]/rsvp`, and `POST /api/events/[slug]/join` per Spec §6.1–§6.3.
- Create `src/components/events/WebinarRegistrationCard.tsx` (reads current Firebase Auth user via existing `useAuth` / Auth context to pre-fill Name & Email and attach Bearer token when signed in; includes Name, Email, optional `speakerQuestion`, hidden honeypot, loading/error states, and confirmation panel with Google Calendar + `.ics` buttons) and mount it in `src/app/events/[event-slug]/page.tsx` when `source === "firestore" && registrationEnabled && status === "published"` and not past `endAt`.
- Create `src/app/events/[event-slug]/rsvp/page.tsx` + `RsvpClient.tsx` (auto-fires `POST /api/events/[slug]/rsvp` in `useEffect` and provides a toggle button to switch between Confirmed and Declined).
- Create `src/app/events/[event-slug]/join/page.tsx` + `JoinClient.tsx` (server validates `joinToken` read-only and chooses waiting-room / ended / cancelled / missing-link / active interstitial; active interstitial calls `POST /api/events/[slug]/join` on mount and runs `window.location.replace(meetLink)` with a visible "Open Google Meet" fallback button).

- [ ] **Step 4: Run tests and Firestore index checker**

Run: `npx vitest run src/app/api/events/__tests__/register-rsvp-join.test.ts && npm run check:firestore-indexes`
Expected: PASS and `check:firestore-indexes` exits 0.

- [ ] **Step 5: Commit**

```bash
git add src/lib/events/rateLimit.ts src/app/api/events/[slug]/register/route.ts src/app/api/events/[slug]/rsvp/route.ts src/app/api/events/[slug]/join/route.ts src/components/events/WebinarRegistrationCard.tsx src/app/events/[event-slug]/page.tsx src/app/events/[event-slug]/rsvp/ src/app/events/[event-slug]/join/ src/app/api/events/__tests__/register-rsvp-join.test.ts
git commit -m "feat(events): add registration, bot-safe RSVP, and tracked Meet join flows"
```

---

### Task 6: Automated Reminder & Lifecycle Runner + GitHub Actions Workflow

**Files:**
- Create: `src/lib/events/reminders.ts`
- Create: `scripts/send-webinar-reminders.ts`
- Create: `.github/workflows/webinar-reminders.yml`
- Test: `src/lib/events/__tests__/reminders.test.ts`

**Interfaces:**
- Consumes: `CommunityEventDoc`, `EventRegistrationDoc`, `WebinarEmailKind`, `resolveAudienceMeterUrl` from `src/types/communityEvents.ts`; batch senders from `src/lib/events/email.ts`; `db` from `src/lib/firebaseAdmin.ts`.
- Produces (from `src/lib/events/reminders.ts`):
  - `sendEventEmailCampaign(eventId: string, kind: WebinarEmailKind, options?: { forceResend?: boolean; reason?: string; dryRun?: boolean }): Promise<{ eligible: number; sent: number; skipped: number; failed: number }>`
  - `runScheduledEventReminders(now?: Date): Promise<{ h24Events: number; h1Events: number; postEventEvents: number; autoCompletedEvents: number; totalSent: number; totalFailed: number }>`

- [ ] **Step 1: Write failing tests for reminder windows, idempotency, `completed` feedback, and auto-complete**

In `src/lib/events/__tests__/reminders.test.ts`:
- **24h window (`[now + 22h, now + 25h]`):** Sends only to `rsvpStatus !== "declined"` where `!emailsSent.h24At`; stamps `emailsSent.h24At` only for `ok: true` results and updates `remindersSent.h24At`.
- **1h window (`[now + 15m, now + 90m]`):** Late registrant who never received `h24At` still receives `h1At`; declined registrant is skipped.
- **Post-event feedback (`status in ["published", "completed"]`, `endAt in [now - 6h, now - 30m]`):** Fires for an event manually marked `"completed"` right after wrap-up; targets ONLY `attended === true` with `!emailsSent.postEventAt`; skips events with neither `audienceMeterPin` nor `audienceMeterUrl`.
- **Idempotency:** Running `runScheduledEventReminders(now)` twice in a row sends 0 emails on the second run.
- **Auto-complete:** A `"published"` event whose `endAt` is >120 minutes in the past is transitioned to `status: "completed"`; an event ended 60 minutes ago remains `"published"`.
- **`sendEventEmailCampaign`:** `dryRun: true` returns `{ eligible, sent: 0, skipped, failed: 0 }` without sending; `forceResend: true` ignores prior `emailsSent[field]`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/lib/events/__tests__/reminders.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `src/lib/events/reminders.ts`, CLI script, and GitHub Actions workflow**

- Implement `sendEventEmailCampaign` and `runScheduledEventReminders` in `src/lib/events/reminders.ts` using Firestore batch updates (chunked at 400 writes/batch) to stamp per-registration `emailsSent.*`.
- Create `scripts/send-webinar-reminders.ts` (loads `dotenv/config`, invokes `runScheduledEventReminders()`, logs summary JSON, exits non-zero on uncaught error).
- Create `.github/workflows/webinar-reminders.yml` (`cron: '*/30 * * * *'` + `workflow_dispatch`, matching `consulting-review-requests.yml` Node 22 + secrets pattern).

- [ ] **Step 4: Run tests and Firestore index checker**

Run: `npx vitest run src/lib/events/__tests__/reminders.test.ts && npm run check:firestore-indexes`
Expected: PASS and `check:firestore-indexes` exits 0.

- [ ] **Step 5: Commit**

```bash
git add src/lib/events/reminders.ts scripts/send-webinar-reminders.ts .github/workflows/webinar-reminders.yml src/lib/events/__tests__/reminders.test.ts
git commit -m "feat(events): add scheduled webinar reminders, auto-complete, and GH Actions cron"
```

---

### Task 7: Admin Events API Routes (CRUD, Meet Sync, Cancel, Signed-URL Media, Registrations & Manual Emails)

**Files:**
- Create: `src/app/api/admin/events/route.ts`
- Create: `src/app/api/admin/events/[eventId]/route.ts`
- Create: `src/app/api/admin/events/[eventId]/meet/route.ts`
- Create: `src/app/api/admin/events/[eventId]/cancel/route.ts`
- Create: `src/app/api/admin/events/[eventId]/media/upload-url/route.ts`
- Create: `src/app/api/admin/events/[eventId]/media/route.ts`
- Create: `src/app/api/admin/events/[eventId]/registrations/route.ts`
- Create: `src/app/api/admin/events/[eventId]/emails/route.ts`
- Test: `src/app/api/admin/events/__tests__/admin-events.test.ts`
- Modify Test: `src/app/api/__tests__/admin-access-matrix.test.ts`

**Interfaces:**
- Consumes: `requireAdminAccess`, `logAdminAction` from `src/lib/adminAccess/server.ts`; schemas & `escapeCsvCell` from `src/types/communityEvents.ts`; `isSlugTakenByMdx` from `src/lib/events/store.ts`; Calendar helpers from `src/lib/google-calendar.ts`; `sendEventEmailCampaign` from `src/lib/events/reminders.ts`; `db`, `storage` from `src/lib/firebaseAdmin.ts`.
- Produces:
  - `GET /api/admin/events?status=...` (`events.read`) → `{ events: CommunityEventDoc[] }`
  - `POST /api/admin/events` (`events.create`) → `201 { event }` (409 on duplicate slug in Firestore or MDX)
  - `GET /api/admin/events/[eventId]` (`events.read`) → `{ event }`
  - `PATCH /api/admin/events/[eventId]` (`events.update`) → `{ event, remindersReset: boolean }`
  - `DELETE /api/admin/events/[eventId]` (`events.delete`) → `{ ok: true }` (cascades registrations, Storage files, and optional Calendar delete)
  - `POST /api/admin/events/[eventId]/meet` (`events.update`, `{ action: "create" | "sync", speakerEmails?: string[] }`) → `{ event, calendarEventId, meetLink }`
  - `POST /api/admin/events/[eventId]/cancel` (`events.cancel`, `{ deleteCalendarEvent, sendCancellationEmail, reason? }`) → `{ event, calendarDeleted, emailResult }`
  - `POST /api/admin/events/[eventId]/media/upload-url` (`events.update`) → `{ uploadUrl, storagePath, assetId, expiresAtMs }`
  - `POST /api/admin/events/[eventId]/media` (`events.update`) → `{ event, url, screenshot? }`
  - `DELETE /api/admin/events/[eventId]/media` (`events.update`, `{ kind: "banner" | "screenshot", screenshotId?: string }`) → `{ event }`
  - `GET /api/admin/events/[eventId]/registrations?status=...&attended=...&q=...&format=csv` (`events.registrations.read`) → JSON `{ registrations, stats }` or `text/csv` attachment
  - `POST /api/admin/events/[eventId]/emails` (`events.emails.send`, `{ kind, forceResend?, dryRun? }`) → `{ eligible, sent, skipped, failed }`

- [ ] **Step 1: Write failing tests for admin event routes & RBAC matrix (including Review Focus #2 & #4)**

In `src/app/api/admin/events/__tests__/admin-events.test.ts`:
- `POST /api/admin/events` rejects duplicate slug (in Firestore or MDX) with `409`; creates draft with defaults, logs `events.create`, and calls `revalidatePath`.
- **Reschedule reminder reset & cancel guard (Review Focus #4):**
  - `PATCH` moving `startAt` forward by >60 minutes on a `published` event clears `remindersSent.h24At`/`h1At` and batch-clears `emailsSent.h24At`/`h1At` on registrations; shifting by 15 minutes does NOT reset them.
  - `PATCH` attempting to set `status: "cancelled"` on a `published` event returns `400` directing caller to `/cancel`.
- `POST /cancel` enforces `events.cancel` (`admin` only), sets `status: "cancelled"` + `registrationEnabled: false`, deletes linked Calendar event when requested, and triggers cancellation emails when requested.
- `POST /media/upload-url` returns `/api/dev/storage-upload?path=...` in dev emulator mode and a v4 signed URL in prod; rejects >10 MB or non-image MIME types with `400`.
- **CSV export safety (Review Focus #2):** `GET /registrations?format=csv` returns `Content-Type: text/csv; charset=utf-8` with `Content-Disposition: attachment` and neutralizes `=cmd|...` in registrant name/speakerQuestion.
- `POST /emails` supports `dryRun: true` preview and enforces `events.emails.send` (`admin` only).

In `src/app/api/__tests__/admin-access-matrix.test.ts`:
- Assert a `moderator` receives `403` with zero Firestore writes on `DELETE /api/admin/events/[eventId]`, `POST /api/admin/events/[eventId]/cancel`, and `POST /api/admin/events/[eventId]/emails`.
- Assert a `moderator` succeeds and logs an audit entry on `POST /api/admin/events` and `PATCH /api/admin/events/[eventId]`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/app/api/admin/events/__tests__/admin-events.test.ts src/app/api/__tests__/admin-access-matrix.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement all 8 admin API route files**

- Follow `student-id-upload-url/route.ts` verbatim for `media/upload-url/route.ts` (storage path `community-events/${eventId}/${assetId}.${ext}`, 10-min expiry, dev-emulator proxy fallback).
- In `media/route.ts`, construct public download URL (in dev emulator: `/api/dev/storage-download?path=...`; in prod: `https://storage.googleapis.com/${bucketName}/${storagePath}` or Firebase Storage URL matching `storage.rules` public read) after checking `file.exists()`.
- In every mutating route, call `logAdminAction` (target `{ type: "community_event", id: eventId }`) and `revalidatePath("/events")` + `revalidatePath(`/events/${slug}`)`.

- [ ] **Step 4: Run tests and Firestore index checker**

Run: `npx vitest run src/app/api/admin/events/__tests__/admin-events.test.ts src/app/api/__tests__/admin-access-matrix.test.ts && npm run check:firestore-indexes`
Expected: PASS and `check:firestore-indexes` exits 0.

- [ ] **Step 5: Commit**

```bash
git add src/app/api/admin/events/ src/app/api/__tests__/admin-access-matrix.test.ts
git commit -m "feat(events): add admin webinar CRUD, Meet sync, cancel, media, registrations, and email APIs"
```

---

### Task 8: Core Team Admin Portal UI (`/admin/events`, `/admin/events/new`, `/admin/events/manage/[id]`)

**Files:**
- Modify: `src/app/admin/events/page.tsx`
- Create: `src/components/admin/events/AdminEventsListClient.tsx`
- Create: `src/app/admin/events/new/page.tsx`
- Create: `src/app/admin/events/manage/[id]/page.tsx`
- Create: `src/components/admin/events/EventEditorForm.tsx`
- Create: `src/components/admin/events/EventMediaUploader.tsx`
- Create: `src/components/admin/events/EventRegistrationsTab.tsx`
- Create: `src/components/admin/events/EventEmailsTab.tsx`
- Create: `src/components/admin/events/EventManageClient.tsx`

**Interfaces:**
- Consumes: All `/api/admin/events/**` endpoints from Task 7; `useAdminAccess` from `src/lib/adminAccess/client.tsx`; `useStreamerMode` from `src/hooks/useStreamerMode.ts`; `ADMIN_EVENTS` from `src/app/admin/events/registry.ts`; `@uiw/react-md-editor` (dynamic `ssr: false` import).
- Produces: Complete `/admin/events` UI for creating, editing, generating Meet links, uploading banners/screenshots, pasting Google Meet AI summaries, viewing/exporting attendance (with Streamer Mode email masking), and triggering emails/cancellation.

- [ ] **Step 1: Upgrade `/admin/events/page.tsx` and create `AdminEventsListClient.tsx`**

- Keep the existing Legacy Hackathon Winners grid (`ADMIN_EVENTS` linking to `/admin/events/${event.id}`) in a dedicated bottom section.
- Add the top **Community Events & Webinars** section fetching `GET /api/admin/events`, with status filter pills (`All`, `Draft`, `Published`, `Completed`, `Cancelled`), funnel counters (`Reg / RSVP / Attended`), Meet indicator badge, and **"+ New Event"** button linking to `/admin/events/new` (gated by `can("events.create")`).

- [ ] **Step 2: Build `EventMediaUploader.tsx` and `EventEditorForm.tsx` (Details & Recap)**

- `EventMediaUploader.tsx`: Handles both single banner upload and multi-file screenshot upload via the two-step signed-URL flow (`POST .../media/upload-url` → `fetch(uploadUrl, { method: "PUT", headers: { "Content-Type": file.type }, body: file })` → `POST .../media`), displays thumbnail grid with editable captions, delete button, and **"Insert into Recap"** / **"Copy Markdown"** helpers.
- `EventEditorForm.tsx`:
  - Core fields (Title, auto-slugify Slug on create, Type, Status `draft | published | completed`, Start Date/Time, Duration, IANA Timezone selector, Speaker display string + optional structured `speakers[]`, Capacity + Unlimited toggle, Registration Open toggle with v1 online-only helper note).
  - **Google Meet panel:** **"Generate Google Meet & Calendar Event"** button (and **"Sync changes to Calendar"** when `googleCalendarEventId` exists) + manual editable `meetLink` input with Copy button.
  - **AudienceMeter panel:** Session PIN or full URL inputs, live preview of resolved `https://app.audiencemeter.pro/s/<pin>` link, and 1-click **"Open link"** button.
  - Two dynamic `@uiw/react-md-editor` blocks: **Event Description** (`bodyMarkdown`) and **Post-Event Recap / Google Meet AI Summary** (`recapSummaryMarkdown`), plus dynamic **Recording Links** (`{ label, url }[]`) editor.
  - **Danger Zone (gated by `can("events.cancel")` / `can("events.delete")`):** Cancel Event modal (checkboxes for Calendar deletion & cancellation email + optional reason) and Delete Event confirmation modal.
- Wire `/admin/events/new/page.tsx` to render `EventEditorForm` in create mode and redirect to `/admin/events/manage/${event.id}` on creation.

- [ ] **Step 3: Build `EventRegistrationsTab.tsx`, `EventEmailsTab.tsx`, `EventManageClient.tsx`, and `/admin/events/manage/[id]/page.tsx`**

- `EventRegistrationsTab.tsx`: KPI cards (`Registered`, `Confirmed RSVP`, `Declined`, `Attended`, `Show-up Rate %`), search + RSVP/Attended filter controls, table masking email addresses when `isStreamerMode` is true, and **"Export CSV"** button downloading `/api/admin/events/${id}/registrations?format=csv`.
- `EventEmailsTab.tsx`: Automated reminder toggles (`24h`, `1h`, `Post-Event Feedback`) saved via `PATCH`, last-sent timestamps, and `can("events.emails.send")`-gated manual send buttons (`24h Reminder`, `1h Reminder`, `Feedback to Attendees`, `Recap & Recording to All Registrants`) that first call `dryRun: true` to show exact recipient count in a confirmation modal before sending.
- `EventManageClient.tsx` & `/admin/events/manage/[id]/page.tsx`: 3-tab shell (**Details & Recap**, **Registrations & Attendance**, **Emails & Reminders**) with a direct **"View Public Page"** link when published/completed.

- [ ] **Step 4: Run full verification suite**

Run:
1. `npx tsc --noEmit`
2. `npm run lint`
3. `npm run check:firestore-indexes`
4. `npm test`
5. `npm run build`

Expected: All 5 commands exit 0 with zero TypeScript, lint, index, test, or build errors.

- [ ] **Step 5: Commit**

```bash
git add src/app/admin/events/ src/components/admin/events/
git commit -m "feat(events): add admin webinars portal with markdown recap, media uploader, and attendance UI"
```

---

## Post-Implementation Deployment Notes (for PR / Release)

1. Deploy Firestore rules, Storage rules, and composite indexes **before or with** the app release:
   ```bash
   npx firebase deploy --only firestore:indexes,firestore:rules,storage --project code-with-ahsan-45496
   ```
2. Verify `.github/workflows/webinar-reminders.yml` secrets (`FIREBASE_SERVICE_ACCOUNT`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID`, `RESEND_API_KEY`, `RESEND_FROM_EMAIL`) are already populated in GitHub Actions (shared with `consulting-review-requests.yml`) and run a manual `workflow_dispatch` test.
