#!/usr/bin/env node
import fs from "node:fs";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { PinterestClient } from "./pinterest.js";
import { createServer } from "./server.js";

const [, , cmd, ...rest] = process.argv;

async function main() {
  const client = new PinterestClient();

  if (!cmd || cmd === "serve") {
    const { server } = createServer(client);
    await server.connect(new StdioServerTransport());
    console.error(`[pinterest-mcp] running on stdio (${client.getStatus().mode})`);
    return;
  }

  if (cmd === "login") {
    const exeIdx = rest.indexOf("--executable-path");
    const executablePath = exeIdx !== -1 ? rest[exeIdx + 1] : undefined;
    const status = await client.login({ executablePath, force: rest.includes("--force") });
    console.log(
      status.authenticated
        ? `✓ Logged in${status.username ? ` as @${status.username}` : ""}. Session saved to ${status.sessionPath}`
        : JSON.stringify(status, null, 2)
    );
    return;
  }

  if (cmd === "import-cookies") {
    const fileIdx = rest.indexOf("--file");
    const raw = fileIdx !== -1 ? fs.readFileSync(rest[fileIdx + 1], "utf8") : fs.readFileSync(0, "utf8");
    console.log(JSON.stringify(await client.importCookies(raw), null, 2));
    return;
  }

  if (cmd === "ensure") {
    const requireAccount = rest.includes("--require-account");
    console.log(JSON.stringify(await client.ensureAuth({ requireAccount }), null, 2));
    return;
  }

  if (cmd === "status") {
    console.log(JSON.stringify(client.getStatus(), null, 2));
    return;
  }

  if (cmd === "logout") {
    console.log(JSON.stringify(client.logout(), null, 2));
    return;
  }

  if (cmd === "search") {
    const query = rest.join(" ").trim();
    if (!query) throw new Error("Usage: pinterest-mcp search <query>");
    console.log(JSON.stringify(await client.searchPins(query, { limit: 10 }), null, 2));
    return;
  }

  console.log(`pinterest-mcp — Pinterest MCP Server & CLI

Usage:
  pinterest-mcp                     Start MCP server (stdio)
  pinterest-mcp ensure              Silently recover/verify session for agents (never opens a window)
  pinterest-mcp login [--force]     Sign in once in your browser (silent recovery first unless --force)
  pinterest-mcp import-cookies      Import cookies from stdin or --file <path>
  pinterest-mcp status              Show auth status and agent guidance
  pinterest-mcp search <query>      Quick search test
  pinterest-mcp logout              Clear saved session`);
}

main().catch((err) => {
  console.error("[pinterest-mcp] Error:", err instanceof Error ? err.message : err);
  process.exit(1);
});
