#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { runLoginPortal } from "./auth/login-portal.js";
import { PinterestClient } from "./client/pinterest-client.js";
import { createPinterestMcpServer, SERVER_NAME, SERVER_VERSION } from "./server.js";

function parseArgs(argv: string[]) {
  const flags: Record<string, string | boolean> = {};
  const positional: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith("-")) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (arg === "-h") {
      flags.help = true;
    } else if (arg === "-v") {
      flags.version = true;
    } else {
      positional.push(arg);
    }
  }
  return { command: positional[0], rest: positional.slice(1), flags };
}

function printHelp(): void {
  console.log(`${SERVER_NAME} v${SERVER_VERSION} — Full-featured Pinterest MCP Server & CLI Client

USAGE:
  pinterest-mcp                           Start MCP server over stdio (default)
  pinterest-mcp --http [--port 3333]      Start MCP server over Streamable HTTP
  pinterest-mcp login [--profile default] Open browser to sign in to your Pinterest account
  pinterest-mcp login-web [--port 3847]   Start local web login portal (click URL in any browser)
  pinterest-mcp import-cookies [--file f] Import Pinterest cookies (file or stdin)
  pinterest-mcp status                    Show active profile & authentication status
  pinterest-mcp profiles                  List saved account profiles
  pinterest-mcp search <query> [--limit 10] Quick search test from terminal
  pinterest-mcp logout [--profile default] Clear saved cookies for a profile

OPTIONS:
  --profile <name>        Use a specific named account profile
  --port <number>         Port for --http mode (default: 3333)
  --host <address>        Host for --http mode (default: 127.0.0.1)
  --executable-path <p>   Custom Chrome/Edge/Chromium binary for 'login'
  -h, --help              Show this help
  -v, --version           Show version
`);
}

async function readStdinText(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function startStdioServer(profile?: string): Promise<void> {
  const client = new PinterestClient({ profile });
  const { server } = createPinterestMcpServer(client);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[${SERVER_NAME}] v${SERVER_VERSION} running on stdio (profile=${client.transport.activeProfile}, mode=${client.getAuthStatus().mode})`);
}

async function startHttpServer(host: string, port: number, profile?: string): Promise<void> {
  const client = new PinterestClient({ profile });
  const sessions = new Map<string, StreamableHTTPServerTransport>();

  const httpServer = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? `${host}:${port}`}`);

    if (url.pathname === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          name: SERVER_NAME,
          version: SERVER_VERSION,
          auth: client.getAuthStatus(),
        })
      );
      return;
    }

    if (url.pathname !== "/mcp") {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Not found. Connect MCP clients to /mcp" }));
      return;
    }

    const sessionId = req.headers["mcp-session-id"] as string | undefined;
    let transport = sessionId ? sessions.get(sessionId) : undefined;

    if (!transport) {
      transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (id) => {
          sessions.set(id, transport!);
        },
      });
      transport.onclose = () => {
        if (transport?.sessionId) sessions.delete(transport.sessionId);
      };
      const { server } = createPinterestMcpServer(client);
      await server.connect(transport);
    }

    await transport.handleRequest(req, res);
  });

  httpServer.listen(port, host, () => {
    console.error(
      `[${SERVER_NAME}] v${SERVER_VERSION} listening on http://${host}:${port}/mcp (health: /health)`
    );
  });
}

async function main(): Promise<void> {
  const { command, rest, flags } = parseArgs(process.argv.slice(2));
  const profile = typeof flags.profile === "string" ? flags.profile : undefined;

  if (flags.help || command === "help") {
    printHelp();
    return;
  }
  if (flags.version || command === "version") {
    console.log(SERVER_VERSION);
    return;
  }

  if (flags.http) {
    const port = Number(flags.port ?? 3333);
    const host = typeof flags.host === "string" ? flags.host : "127.0.0.1";
    await startHttpServer(host, port, profile);
    return;
  }

  if (!command || command === "serve") {
    await startStdioServer(profile);
    return;
  }

  const client = new PinterestClient({ profile });

  switch (command) {
    case "login": {
      const execPath =
        typeof flags["executable-path"] === "string" ? flags["executable-path"] : undefined;
      const status = await client.loginBrowser({ profile, executablePath: execPath });
      console.log(JSON.stringify(status, null, 2));
      return;
    }
    case "login-web": {
      const port = flags.port ? Number(flags.port) : 3847;
      const result = await runLoginPortal(client, {
        profile,
        port,
        onReady: (url) => {
          console.log(`Open this local link in your browser to connect Pinterest:\n${url}\nWaiting for connection...`);
        },
      });
      console.log(JSON.stringify(result.status, null, 2));
      return;
    }
    case "import-cookies": {
      const file = typeof flags.file === "string" ? flags.file : rest[0];
      const raw = file ? fs.readFileSync(file, "utf8") : await readStdinText();
      const status = await client.importCookies(raw, profile);
      console.log(JSON.stringify(status, null, 2));
      return;
    }
    case "status": {
      console.log(JSON.stringify(client.getAuthStatus(), null, 2));
      return;
    }
    case "profiles": {
      console.log(JSON.stringify({ profiles: client.listProfiles() }, null, 2));
      return;
    }
    case "logout": {
      console.log(JSON.stringify(client.logout(profile), null, 2));
      return;
    }
    case "search": {
      const query = rest.join(" ").trim();
      if (!query) {
        console.error("Usage: pinterest-mcp search <query> [--limit 10]");
        process.exit(1);
      }
      const limit = Number(flags.limit ?? 10);
      const res = await client.searchPins({ query, limit });
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    default: {
      console.error(`Unknown command: ${command}`);
      printHelp();
      process.exit(1);
    }
  }
}

main().catch((err) => {
  console.error(`[${SERVER_NAME}] Fatal error:`, err instanceof Error ? err.message : err);
  process.exit(1);
});
