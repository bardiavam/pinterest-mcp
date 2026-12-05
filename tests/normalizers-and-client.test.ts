import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SessionStore } from "../src/auth/session-store.js";
import { PinterestApiError, PinterestClient } from "../src/client/pinterest-client.js";
import {
  matchesPinFilter,
  normalizePin,
  pinsToCsv,
  pinsToMarkdown,
} from "../src/utils/normalizers.js";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pinterest-mcp-client-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function makeMockFetch() {
  return (async (input: string | URL) => {
    const url = String(input);
    if (url === "https://www.pinterest.com/") {
      return new Response('<html><script>{"appVersion":"testver99"}</script></html>', {
        status: 200,
        headers: {
          "set-cookie": "csrftoken=csrf123; Path=/",
        },
      });
    }

    if (url.includes("/resource/BaseSearchResource/get/")) {
      const parsed = new URL(url);
      const data = JSON.parse(parsed.searchParams.get("data") || "{}");
      const query = String(data?.options?.query ?? "");

      if (query === "fail_query") {
        return new Response(
          JSON.stringify({ resource_response: { status: "failure", error: { message: "Simulated error", http_status: 400 } } }),
          { status: 400 }
        );
      }

      const results = [
        { type: "module", id: "mod1", title: { text: "Explore featured boards" } },
        {
          type: "pin",
          id: "1001",
          title: `Shared Pin for ${query}`,
          description: "Minimalist studio lighting design",
          dominant_color: "#222222",
          domain: "behance.net",
          is_promoted: false,
          images: { orig: { url: "https://i.pinimg.com/originals/shared.jpg", width: 1000, height: 1500 } },
          pinner: { username: "studio_a" },
        },
        {
          type: "pin",
          id: `unique_${query.replace(/\s+/g, "_")}`,
          title: `Unique ${query} artwork`,
          description: "Poster typography layout",
          dominant_color: "#eeeeee",
          domain: "dribbble.com",
          is_promoted: false,
          images: { orig: { url: `https://i.pinimg.com/originals/${encodeURIComponent(query)}.jpg`, width: 1200, height: 800 } },
          pinner: { username: "creator_b" },
        },
        {
          type: "pin",
          id: `promo_${query}`,
          title: "Sponsored Ad",
          is_promoted: true,
          images: { orig: { url: "https://i.pinimg.com/originals/ad.jpg", width: 800, height: 800 } },
        },
      ];

      return new Response(
        JSON.stringify({ resource_response: { status: "success", data: { results }, bookmark: "-end-" } }),
        { status: 200 }
      );
    }

    return new Response(JSON.stringify({ resource_response: { status: "success", data: {} } }), {
      status: 200,
    });
  }) as unknown as typeof fetch;
}

describe("normalizers, filters, and exporters", () => {
  it("filters out non-pin modules and computes orientation", () => {
    expect(normalizePin({ type: "module", id: "1" })).toBeNull();
    const portrait = normalizePin({
      type: "pin",
      id: "42",
      title: "Tall Poster",
      images: { orig: { url: "https://i.pinimg.com/originals/a.jpg", width: 800, height: 1400 } },
      domain: "example.com",
    });
    expect(portrait?.orientation).toBe("portrait");
    expect(matchesPinFilter(portrait!, { minWidth: 700, orientation: "portrait", domain: "example" })).toBe(true);
    expect(matchesPinFilter(portrait!, { orientation: "landscape" })).toBe(false);
    expect(matchesPinFilter(portrait!, { minWidth: 1000 })).toBe(false);
  });

  it("exports pins cleanly to CSV and Markdown", () => {
    const pin = normalizePin({
      type: "pin",
      id: "99",
      title: 'Quote, "Design"',
      description: "Clean desk",
      images: { orig: { url: "https://i.pinimg.com/originals/99.jpg", width: 1000, height: 1000 } },
      dominant_color: "#112233",
    })!;
    const csv = pinsToCsv([pin]);
    expect(csv).toContain('"Quote, ""Design"""');
    const md = pinsToMarkdown("Desk Moodboard", [pin]);
    expect(md).toContain("# Desk Moodboard");
    expect(md).toContain("![Quote, \"Design\"](https://i.pinimg.com/originals/99.jpg)");
  });
});

describe("PinterestClient bulk search, trend analytics, and auth guards", () => {
  it("deduplicates across queries, isolates query failures, and exports results", async () => {
    const dir = makeTempDir();
    const client = new PinterestClient({
      sessionStore: new SessionStore(dir),
      fetchImpl: makeMockFetch(),
    });

    const exportFile = path.join(dir, "out.md");
    const report = await client.bulkSearchPins({
      queries: ["minimalist poster", "brutalist web", "fail_query"],
      perQueryLimit: 10,
      filter: { excludePromoted: true },
      exportPath: exportFile,
    });

    expect(report.totalQueries).toBe(3);
    expect(report.succeededQueries).toBe(2);
    expect(report.failedQueries).toBe(1);
    // 1 shared pin + 2 unique pins (shared pin deduplicated once, promoted filtered out)
    expect(report.totalUniquePins).toBe(3);
    expect(report.duplicatesRemoved).toBe(1);
    expect(fs.existsSync(exportFile)).toBe(true);

    const trends = await client.analyzeSearchTrends({ queries: ["minimalist poster"] });
    expect(trends.totalPinsAnalyzed).toBe(3);
    expect(trends.topDomains[0]?.domain).toBeDefined();
    expect(trends.topColors.length).toBeGreaterThan(0);
  });

  it("blocks authenticated-only actions cleanly in guest mode", async () => {
    const dir = makeTempDir();
    const client = new PinterestClient({
      sessionStore: new SessionStore(dir),
      fetchImpl: makeMockFetch(),
    });

    await expect(client.getMyBoards()).rejects.toThrow(PinterestApiError);
    await expect(client.savePin({ pinId: "123", boardId: "456" })).rejects.toThrow(/Authentication required/);
  });
});
