import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { SessionStore } from "../src/auth/session-store.js";
import { PinterestClient } from "../src/client/pinterest-client.js";
import { createPinterestMcpServer } from "../src/server.js";

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("MCP Server end-to-end tool/resource/prompt wiring", () => {
  it("registers all 42 tools, 3 resources, and 3 prompts and handles JSON-RPC calls", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pinterest-mcp-srv-"));
    tempDirs.push(dir);

    const pClient = new PinterestClient({ sessionStore: new SessionStore(dir) });
    const { server } = createPinterestMcpServer(pClient);

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const mcpClient = new Client({ name: "test-client", version: "1.0.0" });

    await Promise.all([server.connect(serverTransport), mcpClient.connect(clientTransport)]);

    const { tools } = await mcpClient.listTools();
    expect(tools.length).toBe(43);
    const toolNames = new Set(tools.map((t) => t.name));
    expect(toolNames.has("auth_login_browser")).toBe(true);
    expect(toolNames.has("auth_login_portal")).toBe(true);
    expect(toolNames.has("auth_import_cookies")).toBe(true);
    expect(toolNames.has("bulk_search_pins")).toBe(true);
    expect(toolNames.has("save_pin")).toBe(true);
    expect(toolNames.has("bulk_save_pins")).toBe(true);
    expect(toolNames.has("export_board")).toBe(true);
    expect(toolNames.has("analyze_search_trends")).toBe(true);

    const { resources } = await mcpClient.listResources();
    expect(resources.map((r) => r.uri).sort()).toEqual([
      "pinterest://me",
      "pinterest://me/boards",
      "pinterest://status",
    ]);

    const { prompts } = await mcpClient.listPrompts();
    expect(prompts.map((p) => p.name).sort()).toEqual([
      "bulk-visual-sourcing",
      "moodboard-research",
      "organize-board",
    ]);

    // Invoke auth_status over MCP
    const statusRes = await mcpClient.callTool({ name: "auth_status", arguments: {} });
    expect(statusRes.isError).toBeFalsy();
    const firstText = (statusRes.content as Array<{ type: string; text: string }>)[0].text;
    const statusJson = JSON.parse(firstText);
    expect(statusJson.mode).toBe("guest");
    expect(statusJson.authenticated).toBe(false);

    // Read pinterest://status resource
    const resRead = await mcpClient.readResource({ uri: "pinterest://status" });
    expect(resRead.contents[0].mimeType).toBe("application/json");

    await mcpClient.close();
    await server.close();
  });
});
