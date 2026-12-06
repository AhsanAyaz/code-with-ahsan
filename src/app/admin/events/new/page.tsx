"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import EventEditorForm from "@/components/admin/events/EventEditorForm";
import { useAdminAccess } from "@/lib/adminAccess/client";

export default function NewAdminEventPage() {
  const { can, status } = useAdminAccess();

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Link
          href="/admin/events"
          className="inline-flex items-center gap-1.5 text-sm text-base-content/60 hover:text-base-content transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Events
        </Link>
        <div>
          <h1 className="text-3xl font-bold">New Community Event</h1>
          <p className="text-base-content/60 mt-1">
            Create a webinar or workshop, configure registration, and publish when ready.
          </p>
        </div>
      </div>

      {status === "ready" && !can("events.create") ? (
        <div role="alert" className="alert alert-error">
          <span>You do not have permission to create community events.</span>
        </div>
      ) : (
        <EventEditorForm mode="create" />
      )}
    </div>
  );
}
