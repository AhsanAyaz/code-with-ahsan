import { useCallback, useSyncExternalStore } from "react";

const STREAMER_MODE_KEY = "streamer_mode_enabled";
const STREAMER_MODE_EVENT = "cwa:streamer-mode-change";

export function subscribeStreamerMode(callback: () => void) {
  if (typeof window === "undefined") return () => {};
  const handleStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === STREAMER_MODE_KEY) {
      callback();
    }
  };
  window.addEventListener(STREAMER_MODE_EVENT, callback);
  window.addEventListener("storage", handleStorage);
  return () => {
    window.removeEventListener(STREAMER_MODE_EVENT, callback);
    window.removeEventListener("storage", handleStorage);
  };
}

export function getStreamerModeSnapshot(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(STREAMER_MODE_KEY) === "true";
  } catch {
    return false;
  }
}

function getServerSnapshot(): boolean {
  return false;
}

export function toggleStreamerModeValue(): boolean {
  if (typeof window === "undefined") return false;
  const nextValue = !getStreamerModeSnapshot();
  try {
    window.localStorage.setItem(STREAMER_MODE_KEY, String(nextValue));
  } catch {
    // Ignore storage quota/privacy-mode errors
  }
  window.dispatchEvent(new Event(STREAMER_MODE_EVENT));
  return nextValue;
}

export function useStreamerMode() {
  const isStreamerMode = useSyncExternalStore(
    subscribeStreamerMode,
    getStreamerModeSnapshot,
    getServerSnapshot
  );

  const toggleStreamerMode = useCallback(() => {
    toggleStreamerModeValue();
  }, []);

  return { isStreamerMode, toggleStreamerMode };
}
