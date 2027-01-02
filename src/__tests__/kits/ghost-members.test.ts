import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockMembersBrowse = vi.fn();
const mockMembersAdd = vi.fn();
const mockMembersEdit = vi.fn();
const mockPostsBrowse = vi.fn();
const mockPostsRead = vi.fn();
const mockPagesBrowse = vi.fn();
const mockPagesRead = vi.fn();

vi.mock("@tryghost/admin-api", () => {
  class MockGhostAdminAPI {
    posts = { browse: mockPostsBrowse, read: mockPostsRead };
    pages = { browse: mockPagesBrowse, read: mockPagesRead };
    members = {
      browse: mockMembersBrowse,
      add: mockMembersAdd,
      edit: mockMembersEdit,
    };
  }
  return { default: MockGhostAdminAPI };
});

describe("Ghost member helpers", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    process.env = {
      ...originalEnv,
      GHOST_ADMIN_API_KEY:
        "0123456789abcdef01234567:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      GHOST_ADMIN_URL: "https://blog.codewithahsan.dev",
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    process.env = originalEnv;
  });

  describe("escapeGhostNqlString()", () => {
    it("escapes single quotes and backslashes for Ghost NQL filter strings", async () => {
      const { escapeGhostNqlString } = await import("@/lib/ghost/admin");

      expect(escapeGhostNqlString("o'connor+dev@example.com")).toBe("o\\'connor+dev@example.com");
      expect(escapeGhostNqlString("a\\b'c")).toBe("a\\\\b\\'c");
      expect(escapeGhostNqlString("plain@example.com")).toBe("plain@example.com");
    });
  });

  describe("upsertGhostMember()", () => {
    it("creates a brand-new member when browse returns an empty list", async () => {
      mockMembersBrowse.mockResolvedValueOnce([]);
      mockMembersAdd.mockResolvedValueOnce({
        id: "m_new",
        email: "o'connor+dev@example.com",
        name: "Ada O'Connor",
        labels: [{ name: "kit-buyer" }, { name: "ai-native-dev-2027" }],
      });

      const { upsertGhostMember } = await import("@/lib/ghost/admin");
      const inputLabels = ["kit-buyer", "ai-native-dev-2027"];

      const result = await upsertGhostMember({
        email: "o'connor+dev@example.com",
        name: "Ada O'Connor",
        labels: inputLabels,
      });

      expect(result).toEqual({ ok: true, action: "created" });
      expect(mockMembersBrowse).toHaveBeenCalledWith({
        filter: "email:'o\\'connor+dev@example.com'",
        limit: 1,
      });
      expect(mockMembersAdd).toHaveBeenCalledWith({
        email: "o'connor+dev@example.com",
        name: "Ada O'Connor",
        labels: ["kit-buyer", "ai-native-dev-2027"],
      });
      expect(mockMembersEdit).not.toHaveBeenCalled();
      expect(inputLabels).toEqual(["kit-buyer", "ai-native-dev-2027"]);
    });

    it("merges and deduplicates labels on an existing member without clobbering name or mutating caller inputs", async () => {
      const existingMember = {
        id: "m_existing",
        email: "jane@example.com",
        name: "Jane Existing",
        labels: [{ name: "roadmap-lead" }, { name: "kit-buyer" }],
      };

      const capturedPayloads: Array<Record<string, unknown>> = [];
      mockMembersBrowse.mockResolvedValueOnce([existingMember]);
      mockMembersEdit.mockImplementationOnce(async (data: Record<string, unknown>) => {
        capturedPayloads.push({ ...data, labels: [...(data.labels as string[])] });
        // Simulate @tryghost/admin-api mutating data by deleting data.id
        delete data.id;
        return {
          ...existingMember,
          labels: [{ name: "roadmap-lead" }, { name: "kit-buyer" }, { name: "ai-native-dev-2027" }],
        };
      });

      const { upsertGhostMember } = await import("@/lib/ghost/admin");
      const callerLabels = ["kit-buyer", "ai-native-dev-2027"];

      const result = await upsertGhostMember({
        email: "jane@example.com",
        name: "Different Name Should Not Clobber",
        labels: callerLabels,
      });

      expect(result).toEqual({ ok: true, action: "updated" });
      expect(mockMembersAdd).not.toHaveBeenCalled();
      expect(capturedPayloads).toEqual([
        {
          id: "m_existing",
          labels: ["roadmap-lead", "kit-buyer", "ai-native-dev-2027"],
        },
      ]);
      expect(capturedPayloads[0]).not.toHaveProperty("name");
      expect(callerLabels).toEqual(["kit-buyer", "ai-native-dev-2027"]);
      expect(existingMember.id).toBe("m_existing");
    });

    it("stays idempotent on replay when existing member already has all labels", async () => {
      const existingAfterFirstSync = {
        id: "m_existing",
        email: "jane@example.com",
        name: "Jane Existing",
        labels: [{ name: "roadmap-lead" }, { name: "kit-buyer" }, { name: "ai-native-dev-2027" }],
      };
      mockMembersBrowse.mockResolvedValueOnce([existingAfterFirstSync]);

      const { upsertGhostMember } = await import("@/lib/ghost/admin");
      const result = await upsertGhostMember({
        email: "jane@example.com",
        name: "Jane Existing",
        labels: ["kit-buyer", "ai-native-dev-2027"],
      });

      expect(result).toEqual({ ok: true, action: "skipped" });
      expect(mockMembersEdit).not.toHaveBeenCalled();
      expect(mockMembersAdd).not.toHaveBeenCalled();
    });

    it("returns { ok: false, action: 'error' } without throwing when Ghost API rejects", async () => {
      mockMembersBrowse.mockRejectedValueOnce(new Error("Ghost 500 error"));
      vi.spyOn(console, "error").mockImplementation(() => undefined);

      const { upsertGhostMember } = await import("@/lib/ghost/admin");
      const result = await upsertGhostMember({
        email: "buyer@example.com",
        name: "Buyer",
        labels: ["kit-buyer", "ai-native-dev-2027"],
      });

      expect(result).toEqual({
        ok: false,
        action: "error",
        error: "Ghost 500 error",
      });
    });

    it("returns { ok: false, action: 'error' } if Ghost API exceeds the 3-second timeout", async () => {
      vi.useFakeTimers();
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      mockMembersBrowse.mockImplementationOnce(() => new Promise(() => undefined));

      const { upsertGhostMember } = await import("@/lib/ghost/admin");
      const promise = upsertGhostMember({
        email: "slow@example.com",
        name: "Slow User",
        labels: ["kit-buyer"],
      });

      await vi.advanceTimersByTimeAsync(3000);
      const result = await promise;

      expect(result.ok).toBe(false);
      expect(result.action).toBe("error");
      expect(result.error).toContain("timed out");
    });

    it("returns skipped without calling Ghost when GHOST_ADMIN_API_KEY is missing", async () => {
      delete process.env.GHOST_ADMIN_API_KEY;
      vi.spyOn(console, "warn").mockImplementation(() => undefined);

      const { upsertGhostMember } = await import("@/lib/ghost/admin");
      const result = await upsertGhostMember({
        email: "buyer@example.com",
        name: "Buyer",
        labels: ["kit-buyer"],
      });

      expect(result.ok).toBe(false);
      expect(result.action).toBe("skipped");
      expect(mockMembersBrowse).not.toHaveBeenCalled();
    });
  });
});
