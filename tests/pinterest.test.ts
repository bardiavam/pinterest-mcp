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

function mockFetch() {
  return (async (input: string | URL) => {
    const url = String(input);
    if (url === "https://www.pinterest.com/") {
      return new Response('<html>{"appVersion":"v1"}</html>', {
        status: 200,
        headers: { "set-cookie": "csrftoken=csrf1; Path=/" },
      });
    }
    if (url.includes("BaseSearchResource")) {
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

  it("registers all 24 MCP tools and serves status", async () => {
    const client = new PinterestClient({ homeDir: tmpDir(), fetchImpl: mockFetch() });
    const { server } = createServer(client);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const mcp = new Client({ name: "test", version: "1.0.0" });
    await Promise.all([server.connect(st), mcp.connect(ct)]);

    const { tools } = await mcp.listTools();
    expect(tools).toHaveLength(24);
    const res = await mcp.callTool({ name: "auth_status", arguments: {} });
    const status = JSON.parse((res.content as any)[0].text);
    expect(status.mode).toBe("guest");

    await mcp.close();
    await server.close();
  });
});
