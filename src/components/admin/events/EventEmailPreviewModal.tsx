"use client";

import { Mail, Send, X } from "lucide-react";
import type { EventEmailAudience, EventEmailPreview } from "@/types/communityEvents";

export interface EventEmailAudienceOption {
  value: EventEmailAudience;
  label: string;
}

export interface EventEmailPreviewModalProps {
  label: string;
  audienceLabel: string;
  audience?: EventEmailAudience;
  audienceOptions?: EventEmailAudienceOption[];
  forceResend: boolean;
  loading: boolean;
  sending: boolean;
  eligible: number;
  skipped: number;
  preview: EventEmailPreview | null;
  error: string | null;
  onChangeAudience?: (nextAudience: EventEmailAudience) => void;
  onToggleForceResend: (nextForceResend: boolean) => void;
  onConfirmSend: () => void;
  onClose: () => void;
}

/**
 * Injects `<base target="_blank">` for the sandboxed preview iframe (`sandbox=""` without
 * `allow-popups`), keeping link URLs inspectable on hover while preventing clicks from
 * navigating the preview frame away from the email.
 */
export function toNonNavigatingPreviewHtml(html: string): string {
  if (/<head[\s>]/i.test(html)) {
    return html.replace(/<head([^>]*)>/i, '<head$1><base target="_blank">');
  }
  return `<base target="_blank">${html}`;
}

export default function EventEmailPreviewModal({
  label,
  audienceLabel,
  audience,
  audienceOptions,
  forceResend,
  loading,
  sending,
  eligible,
  skipped,
  preview,
  error,
  onChangeAudience,
  onToggleForceResend,
  onConfirmSend,
  onClose,
}: EventEmailPreviewModalProps) {
  const sendDisabled = loading || sending || eligible === 0 || !preview || Boolean(error);
  const showAudiencePicker = Boolean(
    audienceOptions && audienceOptions.length > 1 && onChangeAudience
  );

  return (
    <dialog className="modal modal-open" aria-modal="true" aria-labelledby="email-confirm-title">
      <div className="modal-box max-w-3xl w-11/12 max-h-[90vh] flex flex-col p-0 overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-base-300 flex items-start justify-between gap-4">
          <div>
            <h3 id="email-confirm-title" className="font-bold text-lg">
              Preview &amp; Send: {label}
            </h3>
            <p className="text-xs text-base-content/60 mt-0.5">
              Audience: <strong>{audienceLabel}</strong>
            </p>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm btn-circle shrink-0"
            aria-label="Close email preview"
            disabled={sending}
            onClick={onClose}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="px-6 py-4 overflow-y-auto space-y-4 flex-1">
          {error && (
            <div role="alert" className="alert alert-error text-xs py-2">
              <span>{error}</span>
            </div>
          )}

          {/* Recipient Summary + Audience + Force Resend */}
          <div className="bg-base-200 rounded-lg p-4 space-y-3">
            {showAudiencePicker && audienceOptions && onChangeAudience && (
              <fieldset className="space-y-1.5">
                <legend className="text-xs font-semibold uppercase tracking-wide text-base-content/60">
                  Send to
                </legend>
                <div className="flex flex-wrap gap-3">
                  {audienceOptions.map((option) => (
                    <label
                      key={option.value}
                      className="label cursor-pointer justify-start gap-2 py-1 px-2.5 rounded-md bg-base-100 border border-base-300"
                    >
                      <input
                        type="radio"
                        name="email-campaign-audience"
                        className="radio radio-xs radio-primary"
                        value={option.value}
                        checked={audience === option.value}
                        disabled={loading || sending}
                        onChange={() => onChangeAudience(option.value)}
                      />
                      <span className="label-text text-sm">{option.label}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            {loading ? (
              <div className="flex items-center gap-3 py-1">
                <span className="loading loading-spinner loading-sm text-primary" />
                <span className="text-sm">Calculating eligible recipients...</span>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-4 text-sm">
                <div className="flex items-baseline gap-2">
                  <span className="text-base-content/70">Recipients to email now:</span>
                  <span className="text-xl font-bold text-primary">{eligible}</span>
                </div>
                <div className="text-xs text-base-content/60">
                  Already received (skipped): <strong>{skipped}</strong>
                </div>
              </div>
            )}

            <label className="label cursor-pointer justify-start gap-3 py-0">
              <input
                type="checkbox"
                className="checkbox checkbox-sm checkbox-primary"
                checked={forceResend}
                disabled={loading || sending}
                onChange={(e) => onToggleForceResend(e.target.checked)}
              />
              <span className="label-text text-sm">
                Force resend to registrants who already received this email
              </span>
            </label>
          </div>

          {/* Templated Email Preview */}
          <div className="border border-base-300 rounded-lg overflow-hidden bg-base-100">
            <div className="bg-base-200 px-4 py-3 border-b border-base-300 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-base-content/70">
                  <Mail className="w-3.5 h-3.5 text-primary" />
                  <span>Templated Email Preview</span>
                </div>
                <span className="badge badge-ghost badge-xs">Sample recipient</span>
              </div>

              {preview && (
                <div className="text-sm">
                  <span className="text-base-content/60 font-medium">Subject: </span>
                  <span className="font-semibold break-words">{preview.subject}</span>
                </div>
              )}

              <p className="text-xs text-base-content/50">
                Sample preview: [Attendee Name] and personal RSVP/join links are customized for each
                recipient when sent.
              </p>
            </div>

            {loading && !preview ? (
              <div className="flex items-center justify-center gap-3 h-[360px] bg-base-200/40">
                <span className="loading loading-spinner loading-sm text-primary" />
                <span className="text-sm text-base-content/70">Rendering email template...</span>
              </div>
            ) : preview ? (
              <iframe
                srcDoc={toNonNavigatingPreviewHtml(preview.html)}
                sandbox=""
                title={`${label} email preview`}
                className="w-full h-[440px] bg-[#f3f4f6] block border-0"
              />
            ) : (
              <div className="flex items-center justify-center h-[200px] bg-base-200/40 px-4 text-center text-sm text-base-content/60">
                Email preview is unavailable for this campaign configuration.
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-3.5 border-t border-base-300 bg-base-200/50 flex items-center justify-end gap-2">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={sending}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm gap-1.5"
            disabled={sendDisabled}
            onClick={onConfirmSend}
          >
            {sending ? (
              <span className="loading loading-spinner loading-xs" />
            ) : (
              <Send className="w-3.5 h-3.5" />
            )}
            Send to {eligible} recipient{eligible === 1 ? "" : "s"}
          </button>
        </div>
      </div>
      <div className="modal-backdrop" onClick={() => !sending && onClose()} />
    </dialog>
  );
}
