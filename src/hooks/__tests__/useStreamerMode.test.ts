import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  getStreamerModeSnapshot,
  subscribeStreamerMode,
  toggleStreamerModeValue,
} from "../useStreamerMode";

describe("useStreamerMode cross-component store", () => {
  const storageMap = new Map<string, string>();
  const listeners = new Map<string, Set<(event?: unknown) => void>>();

  const fakeWindow = {
    localStorage: {
      getItem: (key: string) => storageMap.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storageMap.set(key, value);
      },
      removeItem: (key: string) => {
        storageMap.delete(key);
      },
    },
    addEventListener: (type: string, cb: (event?: unknown) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(cb);
    },
    removeEventListener: (type: string, cb: (event?: unknown) => void) => {
      listeners.get(type)?.delete(cb);
    },
    dispatchEvent: (event: Event) => {
      for (const cb of listeners.get(event.type) ?? []) {
        cb(event);
      }
      return true;
    },
  };

  const originalWindow = globalThis.window;

  beforeEach(() => {
    storageMap.clear();
    listeners.clear();
    Object.defineProperty(globalThis, "window", {
      value: fakeWindow,
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "window", {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
  });

  it("toggles localStorage and immediately notifies multiple subscribers in the same tab", () => {
    expect(getStreamerModeSnapshot()).toBe(false);

    let sidebarUpdates = 0;
    let tableUpdates = 0;
    const unsub1 = subscribeStreamerMode(() => {
      sidebarUpdates += 1;
    });
    const unsub2 = subscribeStreamerMode(() => {
      tableUpdates += 1;
    });

    expect(toggleStreamerModeValue()).toBe(true);
    expect(getStreamerModeSnapshot()).toBe(true);
    expect(sidebarUpdates).toBe(1);
    expect(tableUpdates).toBe(1);

    expect(toggleStreamerModeValue()).toBe(false);
    expect(getStreamerModeSnapshot()).toBe(false);
    expect(sidebarUpdates).toBe(2);
    expect(tableUpdates).toBe(2);

    unsub1();
    unsub2();
  });

  it("notifies subscribers on cross-tab storage events for streamer_mode_enabled", () => {
    let notified = 0;
    const unsub = subscribeStreamerMode(() => {
      notified += 1;
    });

    // Unrelated key should not notify
    for (const cb of listeners.get("storage") ?? []) {
      cb({ key: "other_key" });
    }
    expect(notified).toBe(0);

    // Matching key notifies
    storageMap.set("streamer_mode_enabled", "true");
    for (const cb of listeners.get("storage") ?? []) {
      cb({ key: "streamer_mode_enabled" });
    }
    expect(notified).toBe(1);
    expect(getStreamerModeSnapshot()).toBe(true);

    unsub();
  });
});
