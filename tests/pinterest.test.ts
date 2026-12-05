import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import {
  isAuthedCookies,
  normalizePin,
  parseCookies,
  PinterestClient,
  PinterestError,
} from "../src/pinterest.js";
import { createServer } from "../src/server.js";

const tmpDirs: string[] = [];
function tmpDir() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "pin-mcp-"));
  tmpDirs.push(d);
  return d;
}

afterEach(() => {
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

function mockFetch(opts: { failFirstSearchWith401?: boolean } = {}) {
  let searchCalls = 0;
  return (async (input: string | URL) => {
    const url = String(input);
    if (url === "https://www.pinterest.com/") {
      return new Response('<html>{"appVersion":"v1"}</html>', {
        status: 200,
        headers: { "set-cookie": "csrftoken=csrf1; Path=/" },
      });
    }
    if (url.includes("UserSettingsResource")) {
      return new Response(
        JSON.stringify({ resource_response: { status: "success", data: { username: "bardiawam" } } }),
        { status: 200 }
      );
    }
    if (url.includes("BaseSearchResource")) {
      searchCalls++;
      if (opts.failFirstSearchWith401 && searchCalls === 1) {
        return new Response(
          JSON.stringify({ resource_response: { status: "failure", error: { message: "Expired session", http_status: 401 } } }),
          { status: 401 }
        );
      }
      const q = JSON.parse(new URL(url).searchParams.get("data") || "{}")?.options?.query ?? "";
      return new Response(
        JSON.stringify({
          resource_response: {
            status: "success",
            bookmark: "-end-",
            data: {
              results: [
                { type: "module", id: "skip" },
                {
                  type: "pin",
                  id: "shared",
                  title: "Shared",
                  images: { orig: { url: "https://i.pinimg.com/shared.jpg", width: 800, height: 1200 } },
                },
                {
                  type: "pin",
                  id: `p_${q}`,
                  title: q,
                  is_promoted: false,
                  images: { orig: { url: `https://i.pinimg.com/${q}.jpg`, width: 1200, height: 800 } },
                },
              ],
            },
          },
        }),
        { status: 200 }
      );
    }
    if (url.startsWith("https://i.pinimg.com/")) {
      return new Response(Buffer.from([0xff, 0xd8, 0xff, 0xd9]), { status: 200 });
    }
    return new Response(JSON.stringify({ resource_response: { status: "success", data: {} } }), { status: 200 });
  }) as unknown as typeof fetch;
}

describe("pinterest-mcp", () => {
  it("parses raw and JSON cookies and detects auth state", () => {
    const raw = parseCookies("Cookie: csrftoken=a; _auth=1; _pinterest_sess=xyz");
    expect(isAuthedCookies(raw)).toBe(true);

    const json = parseCookies(
      JSON.stringify([
        { name: "_auth", value: "0", domain: ".pinterest.com" },
        { name: "other", value: "1", domain: ".google.com" },
      ])
    );
    expect(json).toHaveLength(1);
    expect(isAuthedCookies(json)).toBe(false);
  });

  it("normalizes pins and deduplicates bulk search", async () => {
    expect(normalizePin({ type: "module", id: "1" })).toBeNull();
    const client = new PinterestClient({ homeDir: tmpDir(), fetchImpl: mockFetch() });
    const bulk = await client.bulkSearchPins(["lamp", "chair"]);
    expect(bulk.totalQueries).toBe(2);
    expect(bulk.totalUniquePins).toBe(3);
    expect(bulk.duplicatesRemoved).toBe(1);
  });

  it("blocks mutations when unauthenticated", async () => {
    const client = new PinterestClient({ homeDir: tmpDir(), fetchImpl: mockFetch() });
    await expect(client.getHomeFeed()).rejects.toThrow(PinterestError);
    await expect(client.savePin("1", "2")).rejects.toThrow(PinterestError);
  });

  it("recovers sessions silently from disk via auth_ensure without opening a window", async () => {
    const home = tmpDir();
    const client = new PinterestClient({ homeDir: home, fetchImpl: mockFetch() });

    // Discovery mode never demands login
    const guest = await client.ensureAuth({ requireAccount: false });
    expect(guest.readyForDiscovery).toBe(true);
    expect(guest.actionNeeded).toBe("none");

    // Simulate another process writing a valid session.json
    fs.writeFileSync(
      path.join(home, "session.json"),
      JSON.stringify({
        cookies: [
          { name: "csrftoken", value: "csrf1" },
          { name: "_auth", value: "1" },
          { name: "_pinterest_sess", value: "valid_session_token_value_1234567890" },
        ],
        updatedAt: new Date().toISOString(),
      })
    );

    const recovered = await client.ensureAuth({ requireAccount: true });
    expect(recovered.authenticated).toBe(true);
    expect(recovered.recoveredVia).toBe("session-file");
    expect(recovered.username).toBe("bardiawam");
    expect(recovered.actionNeeded).toBe("none");
  });

  it("auto-recovers read-only GET search on 401 by refreshing guest CSRF", async () => {
    const client = new PinterestClient({
      homeDir: tmpDir(),
      fetchImpl: mockFetch({ failFirstSearchWith401: true }),
    });
    const res = await client.searchPins("bauhaus");
    expect(res.items.length).toBe(2);
  });

  it("curates design references into pins.json, downloads, and contact sheet HTML", async () => {
    const home = tmpDir();
    const outDir = path.join(home, "refs");
    const client = new PinterestClient({ homeDir: home, fetchImpl: mockFetch() });
    const res = await client.curateDesignReferences({
      queries: ["concrete", "braun"],
      outputDir: outDir,
      renderPng: false,
    });
    expect(res.totalUniquePins).toBe(3);
    expect(res.downloadedCount).toBe(3);
    expect(res.htmlSheets).toHaveLength(1);
    expect(fs.existsSync(res.manifestPath)).toBe(true);
    expect(fs.existsSync(res.htmlSheets[0])).toBe(true);
  });

  it("registers all 26 MCP tools, prompt, and serves agent-friendly status", async () => {
    const client = new PinterestClient({ homeDir: tmpDir(), fetchImpl: mockFetch() });
    const { server } = createServer(client);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const mcp = new Client({ name: "test", version: "1.1.0" });
    await Promise.all([server.connect(st), mcp.connect(ct)]);

    const { tools } = await mcp.listTools();
    expect(tools).toHaveLength(26);
    expect(tools.some((t) => t.name === "auth_ensure")).toBe(true);
    expect(tools.some((t) => t.name === "curate_design_references")).toBe(true);

    const { prompts } = await mcp.listPrompts();
    expect(prompts.some((p) => p.name === "design_reference_workflow")).toBe(true);

    const res = await mcp.callTool({ name: "auth_status", arguments: {} });
    const status = JSON.parse((res.content as any)[0].text);
    expect(status.mode).toBe("guest");
    expect(status.readyForDiscovery).toBe(true);
    expect(typeof status.agentGuidance).toBe("string");

    await mcp.close();
    await server.close();
  });
});
