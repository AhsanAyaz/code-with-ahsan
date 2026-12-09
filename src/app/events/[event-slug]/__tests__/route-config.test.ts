import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const PAGE_FILE = path.resolve(__dirname, "../page.tsx");

describe("/events/[event-slug]/page.tsx route config", () => {
  const source = fs.readFileSync(PAGE_FILE, "utf8");

  it("forces dynamic rendering so newly published Firestore webinars never hit a cached ISR 404", () => {
    expect(source).toMatch(/export\s+const\s+dynamic\s*=\s*["']force-dynamic["']/);
    expect(source).not.toMatch(/export\s+(?:async\s+)?function\s+generateStaticParams\b/);
    expect(source).not.toMatch(/export\s+const\s+revalidate\s*=/);
  });

  it("deduplicates event lookups per request using React cache()", () => {
    expect(source).toMatch(/import\s+\{\s*cache\s*\}\s+from\s+["']react["']/);
    expect(source).toMatch(/cache\(\s*\(slug:\s*string\)\s*=>\s*getEventBySlug\(slug\)\s*\)/);
  });
});
