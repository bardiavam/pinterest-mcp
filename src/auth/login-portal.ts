import { randomBytes } from "node:crypto";
import http from "node:http";
import type { PinterestClient } from "../client/pinterest-client.js";
import type { AuthStatus } from "../types.js";

export interface LoginPortalOptions {
  port?: number;
  profile?: string;
  timeoutMs?: number;
  onReady?: (url: string) => void;
}

export interface LoginPortalResult {
  status: AuthStatus;
  url: string;
}

export interface LoginPortalHandle {
  url: string;
  port: number;
  waitForCompletion: Promise<LoginPortalResult>;
  close: () => void;
}

let activePortal: LoginPortalHandle | null = null;

/**
 * Starts a temporary 127.0.0.1-only web portal and resolves as soon as it is listening
 * (so MCP tools can immediately return the clickable URL to the user).
 */
export async function startLoginPortal(
  client: PinterestClient,
  options: LoginPortalOptions = {}
): Promise<LoginPortalHandle> {
  if (activePortal) {
    activePortal.close();
    activePortal = null;
  }

  const token = randomBytes(16).toString("hex");
  const targetProfile = options.profile ?? client.transport.activeProfile;
  const timeoutMs = options.timeoutMs ?? 10 * 60 * 1000;

  let resolveDone!: (val: LoginPortalResult) => void;
  let rejectDone!: (err: unknown) => void;
  let settled = false;
  let portalUrl = "";
  let boundPort = options.port ?? 3847;

  const waitForCompletion = new Promise<LoginPortalResult>((resolve, reject) => {
    resolveDone = resolve;
    rejectDone = reject;
  });

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url ?? "/", `http://${req.headers.host ?? "127.0.0.1"}`);

    // Require per-session token on all routes
    const suppliedToken =
      reqUrl.searchParams.get("token") ??
      (req.headers["x-portal-token"] as string | undefined);

    if (suppliedToken !== token) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Forbidden: invalid or missing session token.");
      return;
    }

    if (req.method === "GET" && reqUrl.pathname === "/") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(renderPortalHtml(token, targetProfile));
      return;
    }

    if (req.method === "POST" && reqUrl.pathname === "/api/connect") {
      try {
        const bodyText = await readBody(req, 512 * 1024);
        const payload = JSON.parse(bodyText) as { cookies?: string; profile?: string };
        const cookieStr = (payload.cookies ?? "").trim();
        const profile = (payload.profile ?? targetProfile).trim() || targetProfile;

        if (!cookieStr) {
          sendJson(res, 400, { ok: false, error: "Please paste your Pinterest cookies first." });
          return;
        }

        const status = await client.importCookies(cookieStr, profile);
        if (!status.authenticated) {
          sendJson(res, 400, {
            ok: false,
            error:
              "Those cookies look like a logged-out guest session (_auth=0 or missing _pinterest_sess). Make sure you are signed in to pinterest.com and copy the full Cookie header or Cookie-Editor JSON.",
          });
          return;
        }

        let profileInfo: { username?: string; fullName?: string; boardCount?: number; pinCount?: number } = {
          username: status.username,
          fullName: status.fullName,
        };
        try {
          const me = await client.getMyProfile();
          profileInfo = {
            username: me.username,
            fullName: me.fullName,
            boardCount: me.boardCount,
            pinCount: me.pinCount,
          };
        } catch {
          // Keep status even if profile endpoint is temporarily rate-limited
        }

        const finalStatus = client.getAuthStatus();
        sendJson(res, 200, {
          ok: true,
          status: finalStatus,
          profile: profileInfo,
        });

        if (!settled) {
          settled = true;
          clearTimeout(timer);
          setTimeout(() => {
            server.close(() => {
              if (activePortal?.url === portalUrl) activePortal = null;
              resolveDone({ status: finalStatus, url: portalUrl });
            });
          }, 800);
        }
      } catch (err) {
        sendJson(res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not found");
  });

  const timer = setTimeout(() => {
    if (!settled) {
      settled = true;
      server.close();
      if (activePortal?.url === portalUrl) activePortal = null;
      rejectDone(new Error(`Login portal timed out after ${Math.round(timeoutMs / 1000)}s.`));
    }
  }, timeoutMs);
  timer.unref?.();

  await new Promise<void>((resolveReady, rejectReady) => {
    const requestedPort = options.port ?? 3847;
    server.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "EADDRINUSE" && requestedPort !== 0) {
        server.listen(0, "127.0.0.1");
        return;
      }
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        rejectReady(err);
      }
    });

    server.listen(requestedPort, "127.0.0.1", () => {
      const addr = server.address();
      boundPort = typeof addr === "object" && addr ? addr.port : requestedPort;
      portalUrl = `http://127.0.0.1:${boundPort}/?token=${token}`;
      options.onReady?.(portalUrl);
      resolveReady();
    });
  });

  const handle: LoginPortalHandle = {
    url: portalUrl,
    port: boundPort,
    waitForCompletion,
    close: () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
      }
      server.close();
      if (activePortal?.url === portalUrl) activePortal = null;
    },
  };
  activePortal = handle;
  // Prevent unhandled rejection if caller doesn't await waitForCompletion
  waitForCompletion.catch(() => {});
  return handle;
}

/**
 * Starts the local login portal and waits until the user completes connecting their account.
 */
export async function runLoginPortal(
  client: PinterestClient,
  options: LoginPortalOptions = {}
): Promise<LoginPortalResult> {
  const handle = await startLoginPortal(client, options);
  return handle.waitForCompletion;
}

function sendJson(res: http.ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(data));
}

function readBody(req: http.IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error("Payload too large."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c
  );
}

function renderPortalHtml(token: string, defaultProfile: string): string {
  const safeProfile = escapeHtml(defaultProfile);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Connect Pinterest — pinterest-mcp</title>
  <style>
    :root { color-scheme: dark; --bg: #0f1115; --card: #171a21; --border: #282d39; --red: #e60023; --red-h: #ff1a3c; --text: #f3f4f6; --muted: #9ca3af; --ok: #22c55e; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: var(--bg); color: var(--text); min-height: 100vh; display: grid; place-items: center; padding: 24px; }
    .card { width: 100%; max-width: 640px; background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 28px; box-shadow: 0 20px 50px rgba(0,0,0,.45); }
    .hdr { display: flex; align-items: center; gap: 12px; margin-bottom: 18px; }
    .dot { width: 38px; height: 38px; border-radius: 10px; background: var(--red); display: grid; place-items: center; font-weight: 800; font-size: 20px; }
    h1 { margin: 0; font-size: 20px; }
    .sub { margin: 2px 0 0; color: var(--muted); font-size: 13px; }
    .steps { background: #12151b; border: 1px solid var(--border); border-radius: 12px; padding: 14px 16px; margin: 16px 0; font-size: 13.5px; line-height: 1.55; color: #d1d5db; }
    .steps ol { margin: 6px 0 0; padding-left: 20px; }
    .steps a { color: #ff5c77; text-decoration: none; font-weight: 600; }
    .steps a:hover { text-decoration: underline; }
    code { background: #232834; padding: 2px 6px; border-radius: 5px; font-size: 12.5px; }
    label { display: block; font-size: 13px; font-weight: 600; margin: 14px 0 6px; color: #e5e7eb; }
    input, textarea { width: 100%; background: #0d1016; border: 1px solid var(--border); border-radius: 10px; color: var(--text); padding: 10px 12px; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12.5px; }
    textarea { min-height: 120px; resize: vertical; }
    input:focus, textarea:focus { outline: none; border-color: var(--red); }
    .row { display: flex; gap: 10px; margin-top: 16px; align-items: center; }
    button { background: var(--red); color: #fff; border: 0; border-radius: 10px; padding: 11px 18px; font-weight: 600; font-size: 14px; cursor: pointer; }
    button:hover { background: var(--red-h); }
    button:disabled { opacity: .6; cursor: wait; }
    .note { font-size: 12px; color: var(--muted); }
    .msg { margin-top: 14px; padding: 12px 14px; border-radius: 10px; font-size: 13.5px; display: none; }
    .msg.err { display: block; background: rgba(230,0,35,.14); border: 1px solid rgba(230,0,35,.4); color: #fca5a5; }
    .msg.ok { display: block; background: rgba(34,197,94,.14); border: 1px solid rgba(34,197,94,.4); color: #86efac; }
  </style>
</head>
<body>
  <div class="card">
    <div class="hdr">
      <div class="dot">P</div>
      <div>
        <h1>Connect Pinterest to pinterest-mcp</h1>
        <p class="sub">100% local (127.0.0.1) — your cookies are saved directly on disk and never sent to any AI chat.</p>
      </div>
    </div>

    <div class="steps">
      <strong>How to grab your session cookies in 10 seconds (Helium / Chrome / Brave / Edge):</strong>
      <ol>
        <li>Open <a href="https://www.pinterest.com/" target="_blank" rel="noreferrer">pinterest.com</a> and make sure you're signed in.</li>
        <li>Press <code>F12</code> → <strong>Network</strong> tab → reload the page (<code>Ctrl+R</code>).</li>
        <li>Click the top request to <code>www.pinterest.com</code> → under <strong>Request Headers</strong>, copy the value of <code>Cookie:</code> (or paste JSON from Cookie-Editor).</li>
      </ol>
    </div>

    <label for="profile">Profile Name</label>
    <input id="profile" value="${safeProfile}" placeholder="default" />

    <label for="cookies">Pinterest Cookies (Cookie header, JSON array, or Netscape cookies.txt)</label>
    <textarea id="cookies" placeholder="csrftoken=...; _auth=1; _pinterest_sess=..."></textarea>

    <div class="row">
      <button id="btn">Verify &amp; Connect Account</button>
      <span class="note">Saved locally to <code>~/.pinterest-mcp/profiles/</code></span>
    </div>

    <div id="msg" class="msg"></div>
  </div>

  <script>
    const btn = document.getElementById("btn");
    const msg = document.getElementById("msg");
    btn.addEventListener("click", async () => {
      msg.className = "msg";
      msg.textContent = "";
      btn.disabled = true;
      btn.textContent = "Verifying with Pinterest...";
      try {
        const res = await fetch("/api/connect?token=${token}", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            profile: document.getElementById("profile").value,
            cookies: document.getElementById("cookies").value
          })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || "Failed to connect.");
        }
        const who = data.profile?.username ? "@" + data.profile.username : "your Pinterest account";
        const stats = data.profile?.boardCount != null ? " (" + data.profile.boardCount + " boards, " + data.profile.pinCount + " pins)" : "";
        msg.className = "msg ok";
        msg.textContent = "Connected as " + who + stats + "! Session saved. You can close this tab and return to your AI assistant.";
        btn.textContent = "Connected ✓";
      } catch (e) {
        msg.className = "msg err";
        msg.textContent = e.message || String(e);
        btn.disabled = false;
        btn.textContent = "Verify & Connect Account";
      }
    });
  </script>
</body>
</html>`;
}
