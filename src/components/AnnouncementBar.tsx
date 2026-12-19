"use client";
import { useEffect, useState } from "react";
import { announcement } from "@/data/announcement";

const DISMISS_KEY = `announcement-dismissed:${announcement.id}`;

const AnnouncementBar = () => {
  // Visibility is decided after mount so server and first client render match.
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!announcement.href) return;
    if (Date.now() > new Date(announcement.endsAt).getTime()) return;
    let dismissed = false;
    try {
      dismissed = localStorage.getItem(DISMISS_KEY) === "1";
    } catch {
      // Storage unavailable (private mode, blocked site data): show the bar.
    }
    // localStorage only exists on the client, so this read has to happen after mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setVisible(!dismissed);
  }, []);

  if (!visible) return null;

  const dismiss = () => {
    setVisible(false);
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // Storage unavailable: the bar stays hidden for this page view only.
    }
  };

  return (
    <div className="relative bg-primary text-primary-content text-sm">
      <div className="px-12 py-2 text-center">
        <a
          href={announcement.href}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-primary-content underline-offset-4 hover:underline focus-visible:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-content rounded-sm"
        >
          {announcement.text} <span aria-hidden="true">→</span>
        </a>
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss announcement"
        className="btn btn-ghost btn-xs btn-circle absolute right-2 sm:right-4 top-1/2 -translate-y-1/2 text-primary-content text-base hover:bg-primary-content/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-content"
      >
        <span aria-hidden="true">×</span>
      </button>
    </div>
  );
};

export default AnnouncementBar;
