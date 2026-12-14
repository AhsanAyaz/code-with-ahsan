"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Award, Download, Eye, Mail, RefreshCw } from "lucide-react";
import { adminFetch } from "@/lib/adminAccess/client";
import { useToast } from "@/contexts/ToastContext";
import type { CommunityEventDoc } from "@/types/communityEvents";
import type { CertificateRecipient } from "@/app/api/admin/events/[eventId]/certificates/route";
import { extractAdminApiError } from "./eventAdminUtils";

type Role = CertificateRecipient["role"];
const CHUNK = 5; // recipients per request: rendering + emailing each takes ~1s

export default function EventCertificatesTab({ event }: { event: CommunityEventDoc }) {
  const toast = useToast();
  const apiBase = `/api/admin/events/${event.id}/certificates`;

  const [recipients, setRecipients] = useState<CertificateRecipient[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [attendedOnly, setAttendedOnly] = useState(true);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const [previewName, setPreviewName] = useState("Jane Doe");
  const [previewRole, setPreviewRole] = useState<Role>("participant");
  const [preview, setPreview] = useState<{ url: string; filename: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminFetch(apiBase);
      if (!res.ok) {
        toast.error(await extractAdminApiError(res, "Failed to load certificate recipients"));
        return;
      }
      const data = (await res.json()) as { recipients: CertificateRecipient[] };
      setRecipients(data.recipients);
      setNames((prev) => {
        const next = { ...prev };
        for (const r of data.recipients) next[r.id] ??= r.issued?.name ?? r.name;
        return next;
      });
    } catch {
      toast.error("Network error loading recipients.");
    } finally {
      setLoading(false);
    }
  }, [apiBase, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => () => void (preview && URL.revokeObjectURL(preview.url)), [preview]);

  const visible = useMemo(
    () => recipients.filter((r) => r.role === "speaker" || !attendedOnly || r.attended),
    [recipients, attendedOnly]
  );
  const nameOf = (r: CertificateRecipient) => (names[r.id] ?? r.name).trim();

  const renderPreview = async (name: string, role: Role) => {
    if (!name.trim()) return toast.error("Enter a name to preview.");
    setBusy("preview");
    try {
      const res = await adminFetch(apiBase, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "preview", role, name: name.trim() }),
      });
      if (!res.ok) return toast.error(await extractAdminApiError(res, "Preview failed"));
      const url = URL.createObjectURL(await res.blob());
      setPreview({ url, filename: `${name.trim().replace(/[^\w.-]+/g, "_")}_certificate.png` });
    } catch {
      toast.error("Network error rendering preview.");
    } finally {
      setBusy(null);
    }
  };

  const issue = async (sendEmail: boolean) => {
    const chosen = visible.filter((r) => selected.has(r.id));
    if (chosen.length === 0) return toast.error("Select at least one recipient.");
    const missingName = chosen.filter((r) => !nameOf(r));
    if (missingName.length) return toast.error("Some selected recipients have no name.");
    if (sendEmail) {
      const noEmail = chosen.filter((r) => !r.email).length;
      const msg =
        `Email certificates to ${chosen.length - noEmail} recipient(s)?` +
        (noEmail ? ` ${noEmail} without an email will only be generated.` : "");
      if (!window.confirm(msg)) return;
    }

    let ok = 0;
    const failed: string[] = [];
    for (let i = 0; i < chosen.length; i += CHUNK) {
      setBusy(
        `${sendEmail ? "Emailing" : "Generating"} ${i + 1}–${Math.min(i + CHUNK, chosen.length)} of ${chosen.length}…`
      );
      const chunk = chosen.slice(i, i + CHUNK);
      // Recipients without email can still be generated, just not emailed.
      const groups = [
        { send: sendEmail, items: chunk.filter((r) => !sendEmail || r.email) },
        { send: false, items: sendEmail ? chunk.filter((r) => !r.email) : [] },
      ].filter((g) => g.items.length);
      for (const g of groups) {
        try {
          const res = await adminFetch(apiBase, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "issue",
              sendEmail: g.send,
              recipients: g.items.map((r) => ({ role: r.role, name: nameOf(r), email: r.email })),
            }),
          });
          if (!res.ok) {
            failed.push(...g.items.map((r) => r.email ?? nameOf(r)));
            continue;
          }
          const data = (await res.json()) as {
            results: Array<{ ok: boolean; email: string | null; error?: string }>;
          };
          for (const r of data.results) {
            if (r.ok) ok++;
            else failed.push(`${r.email ?? "?"} (${r.error})`);
          }
        } catch {
          failed.push(...g.items.map((r) => r.email ?? nameOf(r)));
        }
      }
    }
    setBusy(null);
    if (failed.length)
      toast.error(`${ok} done, ${failed.length} failed: ${failed.slice(0, 3).join(", ")}`);
    else toast.success(`${ok} certificate(s) ${sendEmail ? "emailed" : "generated"}.`);
    setSelected(new Set());
    await load();
  };

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const selectWhere = (pred: (r: CertificateRecipient) => boolean) =>
    setSelected(new Set(visible.filter(pred).map((r) => r.id)));

  const issuedCount = recipients.filter((r) => r.issued).length;
  const emailedCount = recipients.filter((r) => r.issued?.emailedAt).length;

  return (
    <div className="space-y-6">
      {/* Preview */}
      <div className="card bg-base-200">
        <div className="card-body gap-4">
          <h2 className="card-title">
            <Eye className="w-5 h-5" /> Preview
          </h2>
          <div className="flex flex-wrap gap-2 items-end">
            <label className="form-control">
              <span className="label-text text-xs">Name</span>
              <input
                className="input input-bordered input-sm w-64"
                value={previewName}
                onChange={(e) => setPreviewName(e.target.value)}
              />
            </label>
            <label className="form-control">
              <span className="label-text text-xs">Type</span>
              <select
                className="select select-bordered select-sm"
                value={previewRole}
                onChange={(e) => setPreviewRole(e.target.value as Role)}
              >
                <option value="participant">Participant</option>
                <option value="speaker">Speaker</option>
              </select>
            </label>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={busy !== null}
              onClick={() => void renderPreview(previewName, previewRole)}
            >
              {busy === "preview" ? (
                <span className="loading loading-spinner loading-xs" />
              ) : (
                <Eye className="w-4 h-4" />
              )}
              Render
            </button>
            {preview && (
              <a href={preview.url} download={preview.filename} className="btn btn-sm btn-outline">
                <Download className="w-4 h-4" /> Download
              </a>
            )}
          </div>
          {preview && (
            // eslint-disable-next-line @next/next/no-img-element -- local blob preview
            <img
              src={preview.url}
              alt="Certificate preview"
              className="w-full max-w-4xl rounded shadow"
            />
          )}
        </div>
      </div>

      {/* Recipients */}
      <div className="card bg-base-200">
        <div className="card-body gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="card-title">
              <Award className="w-5 h-5" /> Recipients
              <span className="text-sm font-normal text-base-content/60">
                {issuedCount} generated · {emailedCount} emailed
              </span>
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <label className="label cursor-pointer gap-2">
                <input
                  type="checkbox"
                  className="checkbox checkbox-sm"
                  checked={attendedOnly}
                  onChange={(e) => setAttendedOnly(e.target.checked)}
                />
                <span className="label-text">Attended only</span>
              </label>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => void load()}
                disabled={loading}
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-xs" onClick={() => selectWhere(() => true)}>
              Select all ({visible.length})
            </button>
            <button
              type="button"
              className="btn btn-xs"
              onClick={() => selectWhere((r) => !r.issued?.emailedAt)}
            >
              Select not emailed
            </button>
            <button
              type="button"
              className="btn btn-xs btn-ghost"
              onClick={() => setSelected(new Set())}
            >
              Clear
            </button>
            <div className="flex-1" />
            <button
              type="button"
              className="btn btn-sm btn-outline"
              disabled={busy !== null || selected.size === 0}
              onClick={() => void issue(false)}
            >
              <Award className="w-4 h-4" /> Generate ({selected.size})
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={busy !== null || selected.size === 0}
              onClick={() => void issue(true)}
            >
              <Mail className="w-4 h-4" /> Generate &amp; email ({selected.size})
            </button>
          </div>
          {busy && busy !== "preview" && (
            <div className="alert alert-info py-2 text-sm">
              <span className="loading loading-spinner loading-xs" /> {busy}
            </div>
          )}

          {loading ? (
            <div className="flex justify-center py-8">
              <span className="loading loading-spinner" />
            </div>
          ) : visible.length === 0 ? (
            <p className="text-sm text-base-content/60">
              No recipients. Mark attendance in the Registrations tab, untick &quot;Attended
              only&quot;, or add speakers in Details.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="table table-sm">
                <thead>
                  <tr>
                    <th />
                    <th>Type</th>
                    <th>Name on certificate</th>
                    <th>Email</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {visible.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <input
                          type="checkbox"
                          className="checkbox checkbox-sm"
                          checked={selected.has(r.id)}
                          onChange={() => toggle(r.id)}
                          aria-label={`Select ${r.name}`}
                        />
                      </td>
                      <td>
                        <span
                          className={`badge badge-sm ${r.role === "speaker" ? "badge-secondary" : "badge-ghost"}`}
                        >
                          {r.role}
                        </span>
                        {r.role === "participant" && !r.attended && (
                          <span className="badge badge-sm badge-warning ml-1">no-show</span>
                        )}
                      </td>
                      <td>
                        <input
                          className="input input-bordered input-xs w-56"
                          value={names[r.id] ?? r.name}
                          onChange={(e) => setNames((p) => ({ ...p, [r.id]: e.target.value }))}
                          aria-label={`Name on certificate for ${r.email ?? r.name}`}
                        />
                      </td>
                      <td className="text-xs">
                        {r.email ?? <span className="text-warning">no email</span>}
                      </td>
                      <td className="text-xs">
                        {r.issued?.emailedAt ? (
                          <span className="text-success">
                            Emailed {new Date(r.issued.emailedAt).toLocaleString()}
                          </span>
                        ) : r.issued ? (
                          "Generated"
                        ) : (
                          <span className="text-base-content/50">Not generated</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap">
                        <button
                          type="button"
                          className="btn btn-xs btn-ghost"
                          title="Preview with this name"
                          disabled={busy !== null}
                          onClick={() => void renderPreview(nameOf(r), r.role)}
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        {r.issued && (
                          <>
                            <a
                              className="btn btn-xs btn-ghost"
                              title="Download"
                              href={`/api/certificates/${r.id}/image?download=1`}
                            >
                              <Download className="w-4 h-4" />
                            </a>
                            <a
                              className="btn btn-xs btn-ghost"
                              href={`/certificates/${r.id}`}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              Public link
                            </a>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
