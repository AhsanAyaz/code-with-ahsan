"use client";

import { useRef, useState } from "react";
import { Check, Copy, ImagePlus, PlusCircle, Trash2, Upload } from "lucide-react";
import { adminFetch } from "@/lib/adminAccess/client";
import { useToast } from "@/contexts/ToastContext";
import { isSafePublicUrl } from "@/components/events/eventUtils";
import {
  ALLOWED_EVENT_IMAGE_TYPES,
  MAX_EVENT_IMAGE_BYTES,
  type CommunityEventDoc,
  type EventScreenshot,
} from "@/types/communityEvents";
import { extractAdminApiError } from "./eventAdminUtils";

interface EventMediaUploaderProps {
  eventId: string | null;
  bannerImageUrl: string | null;
  screenshots: EventScreenshot[];
  serverScreenshots?: EventScreenshot[];
  canEdit: boolean;
  onEventSynced: (event: CommunityEventDoc) => void;
  onScreenshotsChange: (screenshots: EventScreenshot[]) => void;
  onInsertIntoRecap?: (markdown: string) => void;
}

function validateImageFile(file: File): string | null {
  if (
    !ALLOWED_EVENT_IMAGE_TYPES.includes(file.type as (typeof ALLOWED_EVENT_IMAGE_TYPES)[number])
  ) {
    return `"${file.name}" has unsupported type (${file.type || "unknown"}). Use JPEG, PNG, WebP, or GIF.`;
  }
  if (file.size <= 0 || file.size > MAX_EVENT_IMAGE_BYTES) {
    return `"${file.name}" exceeds the 10 MB upload limit.`;
  }
  return null;
}

function buildScreenshotMarkdown(shot: EventScreenshot, captionOverride?: string): string {
  const alt = (captionOverride ?? shot.caption ?? "").trim() || "Event highlight";
  return `![${alt}](${shot.url})`;
}

async function uploadEventMediaFile(
  eventId: string,
  kind: "banner" | "screenshot",
  file: File
): Promise<{ event: CommunityEventDoc; url: string; screenshot?: EventScreenshot }> {
  const signRes = await adminFetch(`/api/admin/events/${eventId}/media/upload-url`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      kind,
      contentType: file.type,
      fileSizeBytes: file.size,
    }),
  });

  if (!signRes.ok) {
    throw new Error(await extractAdminApiError(signRes, "Failed to request media upload URL"));
  }

  const { uploadUrl, storagePath, assetId } = (await signRes.json()) as {
    uploadUrl: string;
    storagePath: string;
    assetId: string;
  };

  // Direct PUT to signed Storage URL (or dev emulator upload proxy) without Bearer header
  const putRes = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": file.type },
    body: file,
  });

  if (!putRes.ok) {
    throw new Error(`Storage upload failed (${putRes.status}) for "${file.name}"`);
  }

  const finalizeRes = await adminFetch(`/api/admin/events/${eventId}/media`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      kind,
      storagePath,
      assetId,
    }),
  });

  if (!finalizeRes.ok) {
    throw new Error(await extractAdminApiError(finalizeRes, "Failed to attach uploaded media"));
  }

  return (await finalizeRes.json()) as {
    event: CommunityEventDoc;
    url: string;
    screenshot?: EventScreenshot;
  };
}

export default function EventMediaUploader({
  eventId,
  bannerImageUrl,
  screenshots,
  serverScreenshots = screenshots,
  canEdit,
  onEventSynced,
  onScreenshotsChange,
  onInsertIntoRecap,
}: EventMediaUploaderProps) {
  const toast = useToast();
  const bannerInputRef = useRef<HTMLInputElement | null>(null);
  const screenshotsInputRef = useRef<HTMLInputElement | null>(null);

  const [uploadingBanner, setUploadingBanner] = useState(false);
  const [removingBanner, setRemovingBanner] = useState(false);
  const [screenshotProgress, setScreenshotProgress] = useState<string | null>(null);
  const [deletingShotId, setDeletingShotId] = useState<string | null>(null);
  const [savingCaptionId, setSavingCaptionId] = useState<string | null>(null);
  const [copiedShotId, setCopiedShotId] = useState<string | null>(null);

  if (!eventId) {
    return (
      <div className="card bg-base-200 border border-base-300">
        <div className="card-body">
          <h3 className="card-title text-base">Banner &amp; Highlight Screenshots</h3>
          <div className="alert alert-info text-sm">
            <span>Save the event as a draft first to unlock banner and screenshot uploads.</span>
          </div>
        </div>
      </div>
    );
  }

  const safeBannerUrl = isSafePublicUrl(bannerImageUrl, true) ? bannerImageUrl : null;

  const handleBannerSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !canEdit) return;

    const validationError = validateImageFile(file);
    if (validationError) {
      toast.error(validationError);
      return;
    }

    setUploadingBanner(true);
    try {
      const result = await uploadEventMediaFile(eventId, "banner", file);
      onEventSynced(result.event);
      toast.success("Banner image uploaded");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to upload banner");
    } finally {
      setUploadingBanner(false);
    }
  };

  const handleRemoveBanner = async () => {
    if (!canEdit || !safeBannerUrl) return;
    setRemovingBanner(true);
    try {
      const res = await adminFetch(`/api/admin/events/${eventId}/media`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "banner" }),
      });
      if (!res.ok) {
        toast.error(await extractAdminApiError(res, "Failed to remove banner"));
        return;
      }
      const data = (await res.json()) as { event: CommunityEventDoc };
      onEventSynced(data.event);
      toast.success("Banner removed");
    } catch {
      toast.error("Network error removing banner");
    } finally {
      setRemovingBanner(false);
    }
  };

  const handleScreenshotsSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0 || !canEdit) return;

    const validFiles: File[] = [];
    for (const file of files) {
      const err = validateImageFile(file);
      if (err) {
        toast.error(err);
      } else {
        validFiles.push(file);
      }
    }
    if (validFiles.length === 0) return;

    let uploadedCount = 0;
    for (let i = 0; i < validFiles.length; i++) {
      const file = validFiles[i];
      setScreenshotProgress(`Uploading ${i + 1} of ${validFiles.length}: ${file.name}`);
      try {
        const result = await uploadEventMediaFile(eventId, "screenshot", file);
        onEventSynced(result.event);
        uploadedCount += 1;
      } catch (err) {
        toast.error(err instanceof Error ? err.message : `Failed to upload "${file.name}"`);
      }
    }

    setScreenshotProgress(null);
    if (uploadedCount > 0) {
      toast.success(`Uploaded ${uploadedCount} screenshot${uploadedCount === 1 ? "" : "s"}`);
    }
  };

  const handleDeleteScreenshot = async (screenshotId: string) => {
    if (!canEdit) return;
    setDeletingShotId(screenshotId);
    try {
      const res = await adminFetch(`/api/admin/events/${eventId}/media`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "screenshot", screenshotId }),
      });
      if (!res.ok) {
        toast.error(await extractAdminApiError(res, "Failed to delete screenshot"));
        return;
      }
      const data = (await res.json()) as { event: CommunityEventDoc };
      onEventSynced(data.event);
      toast.success("Screenshot removed");
    } catch {
      toast.error("Network error deleting screenshot");
    } finally {
      setDeletingShotId(null);
    }
  };

  const handleCaptionChange = (screenshotId: string, caption: string) => {
    const nextShots = screenshots.map((shot) =>
      shot.id === screenshotId
        ? { ...shot, caption: caption.length > 0 ? caption : undefined }
        : shot
    );
    onScreenshotsChange(nextShots);
  };

  const handleSaveCaption = async (screenshotId: string) => {
    if (!canEdit) return;
    setSavingCaptionId(screenshotId);
    try {
      const normalized = screenshots.map((shot) => ({
        ...shot,
        ...(shot.caption?.trim() ? { caption: shot.caption.trim() } : { caption: undefined }),
      }));
      const res = await adminFetch(`/api/admin/events/${eventId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ screenshots: normalized }),
      });
      if (!res.ok) {
        toast.error(await extractAdminApiError(res, "Failed to save caption"));
        return;
      }
      const data = (await res.json()) as { event: CommunityEventDoc };
      onEventSynced(data.event);
      toast.success("Caption saved");
    } catch {
      toast.error("Network error saving caption");
    } finally {
      setSavingCaptionId(null);
    }
  };

  const handleCopyMarkdown = async (shot: EventScreenshot) => {
    const snippet = buildScreenshotMarkdown(shot);
    try {
      await navigator.clipboard.writeText(snippet);
      setCopiedShotId(shot.id);
      toast.success("Markdown image snippet copied");
      setTimeout(() => {
        setCopiedShotId((curr) => (curr === shot.id ? null : curr));
      }, 2000);
    } catch {
      toast.error("Could not copy to clipboard");
    }
  };

  return (
    <div className="card bg-base-200 border border-base-300">
      <div className="card-body space-y-6">
        <div>
          <h3 className="card-title text-base">Banner &amp; Highlight Screenshots</h3>
          <p className="text-xs text-base-content/60 mt-1">
            Upload JPEG, PNG, WebP, or GIF images up to 10 MB directly to Firebase Storage.
          </p>
        </div>

        {/* Banner Section */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold">Event Banner</span>
            {canEdit && (
              <div className="flex items-center gap-2">
                <input
                  ref={bannerInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  className="hidden"
                  onChange={handleBannerSelected}
                />
                <button
                  type="button"
                  className="btn btn-outline btn-xs gap-1.5"
                  onClick={() => bannerInputRef.current?.click()}
                  disabled={uploadingBanner || removingBanner}
                >
                  {uploadingBanner ? (
                    <span className="loading loading-spinner loading-xs" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  {safeBannerUrl ? "Replace Banner" : "Upload Banner"}
                </button>
                {safeBannerUrl && (
                  <button
                    type="button"
                    className="btn btn-outline btn-error btn-xs gap-1"
                    onClick={handleRemoveBanner}
                    disabled={uploadingBanner || removingBanner}
                  >
                    {removingBanner ? (
                      <span className="loading loading-spinner loading-xs" />
                    ) : (
                      <Trash2 className="w-3.5 h-3.5" />
                    )}
                    Remove
                  </button>
                )}
              </div>
            )}
          </div>

          {safeBannerUrl ? (
            <div className="overflow-hidden rounded-lg border border-base-300 bg-base-300">
              {/* Uploaded Storage / emulator media URLs are dynamic */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={safeBannerUrl}
                alt="Event banner preview"
                className="w-full aspect-video max-h-72 object-contain bg-base-300"
              />
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-base-content/20 bg-base-100/40 px-4 py-6 text-center text-xs text-base-content/50">
              No banner uploaded yet.
            </div>
          )}
        </div>

        <div className="divider my-0" />

        {/* Screenshots Section */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-sm font-semibold">
                Session Screenshots ({screenshots.length}/50)
              </span>
              <p className="text-xs text-base-content/50">
                Displayed in the public recap gallery and available to insert into Recap Markdown.
              </p>
            </div>

            {canEdit && (
              <div>
                <input
                  ref={screenshotsInputRef}
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  className="hidden"
                  onChange={handleScreenshotsSelected}
                />
                <button
                  type="button"
                  className="btn btn-primary btn-xs gap-1.5"
                  onClick={() => screenshotsInputRef.current?.click()}
                  disabled={Boolean(screenshotProgress)}
                >
                  {screenshotProgress ? (
                    <span className="loading loading-spinner loading-xs" />
                  ) : (
                    <ImagePlus className="w-3.5 h-3.5" />
                  )}
                  Upload Screenshots
                </button>
              </div>
            )}
          </div>

          {screenshotProgress && (
            <div className="alert alert-info py-2 text-xs">
              <span className="loading loading-spinner loading-xs" />
              <span>{screenshotProgress}</span>
            </div>
          )}

          {screenshots.length === 0 ? (
            <div className="rounded-lg border border-dashed border-base-content/20 bg-base-100/40 px-4 py-6 text-center text-xs text-base-content/50">
              No screenshots uploaded yet. Select one or multiple images to build the highlight
              gallery.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {screenshots.map((shot) => {
                const currentCaption = shot.caption ?? "";
                const savedShot = serverScreenshots.find((s) => s.id === shot.id);
                const isCaptionDirty = currentCaption !== (savedShot?.caption ?? "");

                return (
                  <div
                    key={shot.id}
                    className="card bg-base-100 border border-base-300 overflow-hidden"
                  >
                    <figure className="bg-base-300 aspect-video overflow-hidden">
                      {isSafePublicUrl(shot.url, true) ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={shot.url}
                          alt={shot.caption || "Event screenshot"}
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <div className="text-xs text-base-content/40 p-4">Invalid image URL</div>
                      )}
                    </figure>

                    <div className="card-body p-3 gap-2.5">
                      <div className="flex gap-1.5 items-center">
                        <input
                          type="text"
                          className="input input-bordered input-xs w-full"
                          placeholder="Add caption (optional)"
                          maxLength={300}
                          value={currentCaption}
                          disabled={!canEdit}
                          onChange={(e) => handleCaptionChange(shot.id, e.target.value)}
                        />
                        {canEdit && isCaptionDirty && (
                          <button
                            type="button"
                            className="btn btn-primary btn-xs shrink-0"
                            disabled={savingCaptionId === shot.id}
                            onClick={() => void handleSaveCaption(shot.id)}
                          >
                            {savingCaptionId === shot.id ? (
                              <span className="loading loading-spinner loading-xs" />
                            ) : (
                              "Save"
                            )}
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {onInsertIntoRecap && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-xs gap-1"
                            onClick={() => {
                              onInsertIntoRecap(buildScreenshotMarkdown(shot));
                              toast.success("Inserted screenshot into Recap");
                            }}
                          >
                            <PlusCircle className="w-3.5 h-3.5" />
                            Insert into Recap
                          </button>
                        )}

                        <button
                          type="button"
                          className="btn btn-ghost btn-xs gap-1"
                          onClick={() => void handleCopyMarkdown(shot)}
                        >
                          {copiedShotId === shot.id ? (
                            <Check className="w-3.5 h-3.5 text-success" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          Copy Markdown
                        </button>

                        {canEdit && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-xs text-error ml-auto"
                            disabled={deletingShotId === shot.id}
                            onClick={() => void handleDeleteScreenshot(shot.id)}
                            aria-label="Delete screenshot"
                          >
                            {deletingShotId === shot.id ? (
                              <span className="loading loading-spinner loading-xs" />
                            ) : (
                              <Trash2 className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
