import { randomBytes } from "node:crypto";
import http from "node:http";
import type { PinterestClient } from "../client/pinterest-client.js";
import type { AuthStatus } from "../types.js";
import { loginWithCredentials } from "./browser-login.js";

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
 * Starts a temporary 127.0.0.1-only login page where the user simply enters their
 * Pinterest email + password (auto-captures cookies via headless Chromium/Helium,
 * never saves or logs the password, never touches AI chat) — with an optional
 * cookie-paste fallback for Google/Apple SSO accounts.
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

  const finishSuccess = async (res: http.ServerResponse) => {
    let profileInfo: {
      username?: string;
      fullName?: string;
      boardCount?: number;
      pinCount?: number;
    } = {};

    try {
      const me = await client.getMyProfile();
      profileInfo = {
        username: me.username,
        fullName: me.fullName,
        boardCount: me.boardCount,
        pinCount: me.pinCount,
      };
    } catch {
      const st = client.getAuthStatus();
      profileInfo = { username: st.username, fullName: st.fullName };
    }

    const finalStatus = client.getAuthStatus();
    sendJson(res, 200, { ok: true, status: finalStatus, profile: profileInfo });

    if (!settled) {
      settled = true;
      clearTimeout(timer);
      setTimeout(() => {
        server.close(() => {
          if (activePortal?.url === portalUrl) activePortal = null;
          resolveDone({ status: finalStatus, url: portalUrl });
        });
      }, 900);
    }
  };

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url ?? "/", `http://${req.headers.host ?? "127.0.0.1"}`);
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

    // Automatic email + password login -> grabs cookies automatically
    if (req.method === "POST" && reqUrl.pathname === "/api/login") {
      try {
        const bodyText = await readBody(req, 64 * 1024);
        const payload = JSON.parse(bodyText) as {
          email?: string;
          password?: string;
          profile?: string;
        };
        const email = (payload.email ?? "").trim();
        const password = payload.password ?? "";
        const profile = (payload.profile ?? targetProfile).trim() || targetProfile;

        if (!email || !password) {
          sendJson(res, 400, { ok: false, error: "Enter both email and password." });
          return;
        }

        const loginRes = await loginWithCredentials({ email, password });
        await client.importCookies(JSON.stringify(loginRes.cookies), profile);
        await finishSuccess(res);
      } catch (err) {
        sendJson(res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }

    // Fallback: direct cookie paste (for Google/Apple SSO accounts)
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
              "Those cookies look logged out (_auth=0 or missing _pinterest_sess). Sign in to pinterest.com first and copy the full Cookie header or Cookie-Editor JSON.",
          });
          return;
        }

        await finishSuccess(res);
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
  waitForCompletion.catch(() => {});
  return handle;
}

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
  <title>Sign in to Pinterest — pinterest-mcp</title>
  <style>
    :root { color-scheme: dark; --bg: #0e1015; --card: #161922; --border: #262b38; --red: #e60023; --red-h: #ff193c; --text: #f3f4f6; --muted: #9ca3af; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: var(--bg); color: var(--text); min-height: 100vh; display: grid; place-items: center; padding: 20px; }
    .card { width: 100%; max-width: 430px; background: var(--card); border: 1px solid var(--border); border-radius: 18px; padding: 28px; box-shadow: 0 24px 60px rgba(0,0,0,.5); }
    .hdr { text-align: center; margin-bottom: 22px; }
    .logo { width: 46px; height: 46px; margin: 0 auto 10px; border-radius: 50%; background: var(--red); display: grid; place-items: center; font-weight: 900; font-size: 24px; color: #fff; }
    h1 { margin: 0; font-size: 21px; }
    .sub { margin: 6px 0 0; color: var(--muted); font-size: 13px; line-height: 1.45; }
    label { display: block; font-size: 13px; font-weight: 600; margin: 14px 0 6px; color: #e5e7eb; }
    input, textarea { width: 100%; background: #0d1016; border: 1px solid var(--border); border-radius: 11px; color: var(--text); padding: 11px 13px; font-size: 14px; font-family: inherit; }
    textarea { min-height: 88px; resize: vertical; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12px; }
    input:focus, textarea:focus { outline: none; border-color: var(--red); }
    button { width: 100%; margin-top: 18px; background: var(--red); color: #fff; border: 0; border-radius: 11px; padding: 12px 18px; font-weight: 700; font-size: 14.5px; cursor: pointer; }
    button:hover { background: var(--red-h); }
    button:disabled { opacity: .6; cursor: wait; }
    .btn-sec { background: #232836; margin-top: 10px; font-weight: 600; font-size: 13.5px; }
    .btn-sec:hover { background: #2d3345; }
    .safe { margin-top: 12px; text-align: center; font-size: 11.5px; color: var(--muted); }
    .msg { margin-top: 14px; padding: 12px 14px; border-radius: 10px; font-size: 13px; line-height: 1.45; display: none; }
    .msg.err { display: block; background: rgba(230,0,35,.14); border: 1px solid rgba(230,0,35,.4); color: #fca5a5; }
    .msg.ok { display: block; background: rgba(34,197,94,.14); border: 1px solid rgba(34,197,94,.4); color: #86efac; }
    details { margin-top: 20px; border-top: 1px solid var(--border); padding-top: 14px; font-size: 12.5px; color: var(--muted); }
    summary { cursor: pointer; color: #cbd5e1; font-weight: 600; }
    code { background: #232836; padding: 1px 5px; border-radius: 4px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="hdr">
      <div class="logo">P</div>
      <h1>Sign in to Pinterest</h1>
      <p class="sub">Signs in locally &amp; grabs your session cookie automatically.<br/>Password is never saved or sent to AI chat.</p>
    </div>

    <form id="loginForm">
      <label for="email">Email</label>
      <input id="email" type="email" autocomplete="email" required placeholder="you@example.com" autofocus />

      <label for="password">Password</label>
      <input id="password" type="password" autocomplete="current-password" required placeholder="••••••••••••" />

      <input id="profile" type="hidden" value="${safeProfile}" />
      <button id="loginBtn" type="submit">Sign In &amp; Connect Automatically</button>
    </form>

    <div class="safe">100% local on <code>127.0.0.1</code> · saves cookies only to <code>~/.pinterest-mcp/</code></div>
    <div id="msg" class="msg"></div>

    <details>
      <summary>Use Google/Apple SSO? Connect via cookies instead</summary>
      <p style="margin:8px 0">Paste a <code>Cookie</code> header or Cookie-Editor JSON from pinterest.com:</p>
      <textarea id="cookies" placeholder="csrftoken=...; _auth=1; _pinterest_sess=..."></textarea>
      <button id="cookieBtn" type="button" class="btn-sec">Connect with Cookies</button>
    </details>
  </div>

  <script>
    const msg = document.getElementById("msg");
    const loginBtn = document.getElementById("loginBtn");
    const cookieBtn = document.getElementById("cookieBtn");

    function showOk(data) {
      const who = data.profile?.username ? "@" + data.profile.username : "your Pinterest account";
      const stats = data.profile?.boardCount != null ? " (" + data.profile.boardCount + " boards, " + data.profile.pinCount + " pins)" : "";
      msg.className = "msg ok";
      msg.textContent = "Connected as " + who + stats + "! Cookies saved automatically. You can close this tab now.";
    }
    function showErr(err) {
      msg.className = "msg err";
      msg.textContent = err;
    }

    document.getElementById("loginForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      msg.className = "msg";
      loginBtn.disabled = true;
      loginBtn.textContent = "Signing in & grabbing cookies...";
      try {
        const res = await fetch("/api/login?token=${token}", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: document.getElementById("email").value,
            password: document.getElementById("password").value,
            profile: document.getElementById("profile").value
          })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || "Sign in failed.");
        showOk(data);
        loginBtn.textContent = "Connected ✓";
      } catch (err) {
        showErr(err.message || String(err));
        loginBtn.disabled = false;
        loginBtn.textContent = "Sign In & Connect Automatically";
      }
    });

    cookieBtn.addEventListener("click", async () => {
      msg.className = "msg";
      cookieBtn.disabled = true;
      cookieBtn.textContent = "Verifying cookies...";
      try {
        const res = await fetch("/api/connect?token=${token}", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            cookies: document.getElementById("cookies").value,
            profile: document.getElementById("profile").value
          })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || "Failed to connect.");
        showOk(data);
        cookieBtn.textContent = "Connected ✓";
      } catch (err) {
        showErr(err.message || String(err));
        cookieBtn.disabled = false;
        cookieBtn.textContent = "Connect with Cookies";
      }
    });
  </script>
</body>
</html>`;
}
