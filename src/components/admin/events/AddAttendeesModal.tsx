"use client";

import { useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Upload, UserPlus, X } from "lucide-react";
import { adminFetch } from "@/lib/adminAccess/client";
import { useToast } from "@/contexts/ToastContext";
import { useStreamerMode } from "@/hooks/useStreamerMode";
import { getAnonymizedEmail } from "@/utils/streamer-mode";
import {
  AdminImportAttendeeSchema,
  type AdminImportAttendeeInput,
  type CommunityEventStatus,
} from "@/types/communityEvents";
import { parseAttendeesCsv } from "./csvImportUtils";
import { extractAdminApiError } from "./eventAdminUtils";

type ImportTab = "csv" | "single";

interface ImportBatchResponse {
  ok?: boolean;
  added?: number;
  skippedDuplicates?: number;
  capacityExceeded?: number;
  emailsSent?: number;
  emailsFailed?: number;
  emailFailures?: Array<{ email: string; reason: string }>;
  registrationCount?: number;
  error?: string;
}

interface ImportSummary {
  added: number;
  skippedDuplicates: number;
  capacityExceeded: number;
  emailsSent: number;
  emailsFailed: number;
  emailFailures: Array<{ email: string; reason: string }>;
  registrationCount?: number;
}

export interface AddAttendeesModalProps {
  eventId: string;
  eventStatus: CommunityEventStatus;
  open: boolean;
  onClose: () => void;
  onImported: (nextRegistrationCount?: number) => void;
}

const CLIENT_BATCH_SIZE = 8;
const PREVIEW_LIMIT = 10;

export default function AddAttendeesModal({
  eventId,
  eventStatus,
  open,
  onClose,
  onImported,
}: AddAttendeesModalProps) {
  const toast = useToast();
  const { isStreamerMode } = useStreamerMode();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [activeTab, setActiveTab] = useState<ImportTab>("csv");
  const [csvText, setCsvText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);

  const [singleName, setSingleName] = useState("");
  const [singleEmail, setSingleEmail] = useState("");

  const [sendConfirmationEmail, setSendConfirmationEmail] = useState(true);
  const [bypassCapacity, setBypassCapacity] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState<{ currentBatch: number; totalBatches: number } | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<ImportSummary | null>(null);

  const parsedCsv = useMemo(() => parseAttendeesCsv(csvText), [csvText]);

  if (!open) return null;

  const handleClose = () => {
    if (submitting) return;
    setError(null);
    setSummary(null);
    setProgress(null);
    onClose();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setSummary(null);
    try {
      const text = await file.text();
      setCsvText(text);
      setFileName(file.name);
    } catch {
      setError("Could not read the selected CSV file.");
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const resolveAttendeesToImport = (): AdminImportAttendeeInput[] | null => {
    if (activeTab === "single") {
      const check = AdminImportAttendeeSchema.safeParse({
        name: singleName,
        email: singleEmail,
      });
      if (!check.success) {
        setError(check.error.issues[0]?.message ?? "Please enter a valid name and email.");
        return null;
      }
      return [check.data];
    }

    if (parsedCsv.attendees.length === 0) {
      setError("No valid attendees found. Provide Full Name and Email columns or Name, Email lines.");
      return null;
    }

    return parsedCsv.attendees;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSummary(null);

    const attendees = resolveAttendeesToImport();
    if (!attendees || attendees.length === 0) return;

    const batches: AdminImportAttendeeInput[][] = [];
    for (let i = 0; i < attendees.length; i += CLIENT_BATCH_SIZE) {
      batches.push(attendees.slice(i, i + CLIENT_BATCH_SIZE));
    }

    setSubmitting(true);
    const totals: ImportSummary = {
      added: 0,
      skippedDuplicates: 0,
      capacityExceeded: 0,
      emailsSent: 0,
      emailsFailed: 0,
      emailFailures: [],
      registrationCount: undefined,
    };

    try {
      for (let i = 0; i < batches.length; i += 1) {
        setProgress({ currentBatch: i + 1, totalBatches: batches.length });

        const res = await adminFetch(`/api/admin/events/${eventId}/registrations`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            attendees: batches[i],
            sendConfirmationEmail,
            bypassCapacity,
          }),
        });

        if (!res.ok) {
          const fallbackMsg = `Server returned HTTP ${res.status}`;
          const msg = await extractAdminApiError(res, fallbackMsg);
          setError(
            batches.length > 1
              ? `Batch ${i + 1} of ${batches.length} failed: ${msg}`
              : msg
          );
          if (totals.added > 0 || totals.emailsSent > 0) {
            setSummary(totals);
          }
          // Always refresh the table in case Firestore writes succeeded before a timeout.
          onImported(totals.registrationCount);
          return;
        }

        const data = (await res.json()) as ImportBatchResponse;
        totals.added += data.added ?? 0;
        totals.skippedDuplicates += data.skippedDuplicates ?? 0;
        totals.capacityExceeded += data.capacityExceeded ?? 0;
        totals.emailsSent += data.emailsSent ?? 0;
        totals.emailsFailed += data.emailsFailed ?? 0;
        if (Array.isArray(data.emailFailures)) {
          totals.emailFailures.push(...data.emailFailures);
        }
        if (typeof data.registrationCount === "number") {
          totals.registrationCount = data.registrationCount;
        }
      }

      setSummary(totals);
      onImported(totals.registrationCount);

      if (activeTab === "single" && totals.added > 0) {
        setSingleName("");
        setSingleEmail("");
      }

      if (totals.added > 0 || totals.emailsSent > 0) {
        toast.success(
          totals.added > 0
            ? `Added ${totals.added} attendee${totals.added === 1 ? "" : "s"}${
                sendConfirmationEmail
                  ? ` (${totals.emailsSent} confirmation email${totals.emailsSent === 1 ? "" : "s"} sent)`
                  : ""
              }`
            : `Sent ${totals.emailsSent} pending confirmation email${totals.emailsSent === 1 ? "" : "s"}`
        );
      } else if (totals.skippedDuplicates > 0) {
        toast.info("All listed emails were already registered and confirmed for this event.");
      }
    } catch {
      setError("Network error while importing attendees.");
      if (totals.added > 0) {
        setSummary(totals);
        onImported(totals.registrationCount);
      }
    } finally {
      setSubmitting(false);
      setProgress(null);
    }
  };

  const candidateCount = activeTab === "csv" ? parsedCsv.attendees.length : singleName.trim() && singleEmail.trim() ? 1 : 0;

  return (
    <div
      className="modal modal-open"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-attendees-modal-title"
    >
      <div className="modal-box max-w-2xl bg-base-200 border border-base-300 space-y-5">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 id="add-attendees-modal-title" className="text-lg font-bold">
              Add Attendees
            </h3>
            <p className="text-xs text-base-content/60">
              Add individual attendees or import a CSV export (such as Google Forms responses).
              Existing emails are skipped automatically.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm btn-circle"
            aria-label="Close modal"
            onClick={handleClose}
            disabled={submitting}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div role="tablist" className="tabs tabs-boxed bg-base-300/60 p-1 w-fit">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "csv"}
            className={`tab tab-sm gap-1.5 ${
              activeTab === "csv" ? "tab-active bg-primary text-primary-content rounded" : ""
            }`}
            onClick={() => {
              setActiveTab("csv");
              setError(null);
              setSummary(null);
            }}
            disabled={submitting}
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Import CSV / Paste
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "single"}
            className={`tab tab-sm gap-1.5 ${
              activeTab === "single" ? "tab-active bg-primary text-primary-content rounded" : ""
            }`}
            onClick={() => {
              setActiveTab("single");
              setError(null);
              setSummary(null);
            }}
            disabled={submitting}
          >
            <UserPlus className="w-3.5 h-3.5" />
            Single Attendee
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {activeTab === "csv" ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,text/csv,.tsv,text/tab-separated-values"
                  className="hidden"
                  onChange={handleFileChange}
                />
                <button
                  type="button"
                  className="btn btn-outline btn-sm gap-1.5"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={submitting}
                >
                  <Upload className="w-4 h-4" />
                  Upload CSV File
                </button>
                {fileName && (
                  <span className="text-xs text-base-content/70 font-mono truncate max-w-xs">
                    {fileName}
                  </span>
                )}
                {csvText && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => {
                      setCsvText("");
                      setFileName(null);
                      setSummary(null);
                      setError(null);
                    }}
                    disabled={submitting}
                  >
                    Clear
                  </button>
                )}
              </div>

              <label className="form-control w-full">
                <div className="label py-1">
                  <span className="label-text text-xs">
                    Or paste CSV / Google Sheets rows (auto-detects Full Name and Email columns)
                  </span>
                </div>
                <textarea
                  className="textarea textarea-bordered font-mono text-xs h-32 w-full"
                  placeholder={"Full Name,Email\nJane Doe,jane@example.com\nJohn Smith,john@example.com"}
                  value={csvText}
                  onChange={(e) => {
                    setCsvText(e.target.value);
                    setSummary(null);
                    setError(null);
                  }}
                  disabled={submitting}
                />
              </label>

              {csvText.trim().length > 0 && (
                <div className="rounded-lg bg-base-100 border border-base-300 p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="badge badge-success badge-sm">
                      {parsedCsv.attendees.length} valid
                    </span>
                    {parsedCsv.duplicateCount > 0 && (
                      <span className="badge badge-warning badge-sm">
                        {parsedCsv.duplicateCount} duplicate in file
                      </span>
                    )}
                    {parsedCsv.invalidRows.length > 0 && (
                      <span className="badge badge-error badge-sm">
                        {parsedCsv.invalidRows.length} invalid
                      </span>
                    )}
                    {parsedCsv.detectedColumns.hasHeader && (
                      <span className="text-base-content/60">
                        Detected columns:{" "}
                        <span className="font-mono">
                          {parsedCsv.detectedColumns.nameColumn ?? "(none)"}
                        </span>
                        {" & "}
                        <span className="font-mono">
                          {parsedCsv.detectedColumns.emailColumn ?? "(none)"}
                        </span>
                      </span>
                    )}
                  </div>

                  {parsedCsv.attendees.length > 0 && (
                    <div className="overflow-x-auto max-h-40 overflow-y-auto">
                      <table className="table table-xs w-full">
                        <thead>
                          <tr>
                            <th>Name</th>
                            <th>Email</th>
                          </tr>
                        </thead>
                        <tbody>
                          {parsedCsv.attendees.slice(0, PREVIEW_LIMIT).map((row, idx) => (
                            <tr key={row.email}>
                              <td>{row.name}</td>
                              <td className="font-mono text-xs">
                                {getAnonymizedEmail(row.email, `preview-${idx}`, isStreamerMode)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {parsedCsv.attendees.length > PREVIEW_LIMIT && (
                        <p className="text-[11px] text-base-content/50 pt-1">
                          Showing first {PREVIEW_LIMIT} of {parsedCsv.attendees.length} attendees.
                        </p>
                      )}
                    </div>
                  )}

                  {parsedCsv.invalidRows.length > 0 && (
                    <div className="text-xs text-error space-y-0.5">
                      <p className="font-semibold">Skipped invalid rows:</p>
                      {parsedCsv.invalidRows.slice(0, 5).map((inv) => (
                        <p key={`${inv.rowNumber}-${inv.raw}`} className="font-mono truncate">
                          Row {inv.rowNumber}: {inv.reason} ({inv.raw})
                        </p>
                      ))}
                      {parsedCsv.invalidRows.length > 5 && (
                        <p>...and {parsedCsv.invalidRows.length - 5} more invalid rows.</p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="form-control w-full">
                <div className="label py-1">
                  <span className="label-text text-xs font-medium">Full Name</span>
                </div>
                <input
                  type="text"
                  className="input input-bordered input-sm w-full"
                  placeholder="Jane Doe"
                  value={singleName}
                  onChange={(e) => {
                    setSingleName(e.target.value);
                    setError(null);
                  }}
                  disabled={submitting}
                  required
                />
              </label>

              <label className="form-control w-full">
                <div className="label py-1">
                  <span className="label-text text-xs font-medium">Email</span>
                </div>
                <input
                  type="email"
                  className="input input-bordered input-sm w-full"
                  placeholder="jane@example.com"
                  value={singleEmail}
                  onChange={(e) => {
                    setSingleEmail(e.target.value);
                    setError(null);
                  }}
                  disabled={submitting}
                  required
                />
              </label>
            </div>
          )}

          {/* Options */}
          <div className="rounded-lg bg-base-100 border border-base-300 p-3 space-y-2.5">
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                className="toggle toggle-primary toggle-sm mt-0.5"
                checked={sendConfirmationEmail}
                onChange={(e) => setSendConfirmationEmail(e.target.checked)}
                disabled={submitting}
              />
              <div>
                <div className="text-sm font-medium">Send confirmation email</div>
                <div className="text-xs text-base-content/60">
                  Sends each newly added attendee their confirmation email with the .ics calendar
                  invite, 1-click RSVP links, and personal Google Meet join link.
                </div>
              </div>
            </label>

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                className="toggle toggle-secondary toggle-sm mt-0.5"
                checked={bypassCapacity}
                onChange={(e) => setBypassCapacity(e.target.checked)}
                disabled={submitting}
              />
              <div>
                <div className="text-sm font-medium">Bypass event capacity limit</div>
                <div className="text-xs text-base-content/60">
                  Keep enabled when importing pre-registered attendees from an external form so no
                  one is dropped if the event cap is reached.
                </div>
              </div>
            </label>
          </div>

          {eventStatus === "draft" && sendConfirmationEmail && (
            <div role="alert" className="alert alert-warning text-xs py-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                This event is still a Draft. Publish it before sending confirmation emails so the
                event and RSVP links inside the email are live.
              </span>
            </div>
          )}

          {progress && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs text-base-content/70">
                <span>
                  Importing batch {progress.currentBatch} of {progress.totalBatches}
                  {sendConfirmationEmail ? " (sending confirmation emails)..." : "..."}
                </span>
                <span>
                  {Math.round((progress.currentBatch / progress.totalBatches) * 100)}%
                </span>
              </div>
              <progress
                className="progress progress-primary w-full"
                value={progress.currentBatch}
                max={progress.totalBatches}
              />
            </div>
          )}

          {error && (
            <div role="alert" className="alert alert-error text-xs py-2.5">
              <span>{error}</span>
            </div>
          )}

          {summary && (
            <div role="status" className="alert alert-success text-xs py-3 flex-col items-start gap-1">
              <div className="flex items-center gap-1.5 font-semibold">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Import complete</span>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                <span>Added: {summary.added}</span>
                <span>Already registered (skipped): {summary.skippedDuplicates}</span>
                {summary.capacityExceeded > 0 && (
                  <span>Skipped (capacity full): {summary.capacityExceeded}</span>
                )}
                {sendConfirmationEmail && (
                  <span>
                    Confirmation emails sent: {summary.emailsSent}
                    {summary.emailsFailed > 0 ? ` (${summary.emailsFailed} failed)` : ""}
                  </span>
                )}
              </div>
              {summary.emailFailures.length > 0 && (
                <div className="w-full pt-1 text-[11px] opacity-90">
                  Failed emails:{" "}
                  {summary.emailFailures
                    .map((f) => `${getAnonymizedEmail(f.email, f.email, isStreamerMode)} (${f.reason})`)
                    .join(", ")}
                </div>
              )}
            </div>
          )}

          <div className="modal-action pt-1">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={handleClose}
              disabled={submitting}
            >
              {summary ? "Done" : "Cancel"}
            </button>
            <button
              type="submit"
              className="btn btn-primary btn-sm gap-1.5"
              disabled={submitting || candidateCount === 0}
            >
              {submitting ? (
                <span className="loading loading-spinner loading-xs" />
              ) : (
                <UserPlus className="w-4 h-4" />
              )}
              {submitting
                ? "Importing..."
                : activeTab === "csv"
                  ? `Import ${parsedCsv.attendees.length} Attendee${parsedCsv.attendees.length === 1 ? "" : "s"}`
                  : "Add Attendee"}
            </button>
          </div>
        </form>
      </div>
      <div className="modal-backdrop bg-black/50" onClick={handleClose} />
    </div>
  );
}
