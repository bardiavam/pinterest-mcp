import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const BASE = "https://www.pinterest.com";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export interface Cookie {
  name: string;
  value: string;
  domain?: string;
  path?: string;
}

export interface SessionData {
  cookies: Cookie[];
  appVersion?: string;
  username?: string;
  updatedAt: string;
}

export interface Pin {
  id: string;
  url: string;
  title: string;
  description: string;
  imageUrl?: string;
  width?: number;
  height?: number;
  orientation?: "portrait" | "landscape" | "square";
  dominantColor?: string;
  isVideo: boolean;
  videoUrl?: string;
  isPromoted: boolean;
  link?: string;
  domain?: string;
  pinner?: string;
  query?: string;
  board?: { id?: string; name?: string; url?: string };
}

export interface AuthEnsureResult {
  authenticated: boolean;
  mode: "authenticated" | "guest";
  readyForDiscovery: boolean;
  readyForAccountTools: boolean;
  recoveredVia?: "memory" | "session-file" | "env-cookies" | "local-export" | "browser-profile" | "credentials";
  actionNeeded: "none" | "call_auth_login";
  agentGuidance: string;
  username?: string;
  hasSavedBrowserProfile: boolean;
  sessionPath: string;
}

export interface Board {
  id: string;
  name: string;
  url: string;
  description: string;
  privacy: string;
  pinCount: number;
  owner?: string;
}

export interface SearchFilter {
  minWidth?: number;
  minHeight?: number;
  orientation?: "portrait" | "landscape" | "square";
  onlyVideos?: boolean;
  excludePromoted?: boolean;
  domain?: string;
}

export class PinterestError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly resource?: string
  ) {
    super(message);
    this.name = "PinterestError";
  }
}

export function parseCookies(input: string): Cookie[] {
  const s = input.trim();
  if (!s) return [];

  if (s.startsWith("[") || s.startsWith("{")) {
    try {
      const parsed = JSON.parse(s);
      const arr = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.cookies)
          ? parsed.cookies
          : null;
      if (arr) {
        return arr
          .filter((c: any) => c?.name && (!c.domain || String(c.domain).includes("pinterest")))
          .map((c: any) => ({
            name: String(c.name).trim(),
            value: String(c.value ?? ""),
            domain: c.domain ? String(c.domain) : ".pinterest.com",
            path: c.path ? String(c.path) : "/",
          }));
      }
      if (parsed && typeof parsed === "object") {
        return Object.entries(parsed)
          .filter(([, v]) => typeof v === "string" || typeof v === "number")
          .map(([name, value]) => ({ name, value: String(value), domain: ".pinterest.com", path: "/" }));
      }
    } catch {
      // fall through
    }
  }

  return s
    .replace(/^cookie:\s*/i, "")
    .split(";")
    .map((p) => {
      const i = p.indexOf("=");
      return i > 0 ? { name: p.slice(0, i).trim(), value: p.slice(i + 1).trim() } : null;
    })
    .filter((c): c is Cookie => Boolean(c?.name));
}

export function isAuthedCookies(cookies: Cookie[]): boolean {
  const auth = cookies.find((c) => c.name === "_auth")?.value;
  const sess = cookies.find((c) => c.name === "_pinterest_sess")?.value;
  if (auth === "1") return Boolean(sess);
  if (auth === "0") return false;
  return Boolean(sess && sess.length > 40);
}

export function normalizePin(raw: any): Pin | null {
  if (!raw || typeof raw !== "object") return null;
  if (raw.type && raw.type !== "pin" && !raw.images) return null;
  if (!raw.id && !raw.images) return null;

  const imgs = raw.images ?? {};
  const best = imgs.orig ?? imgs["736x"] ?? imgs["564x"] ?? imgs["474x"] ?? imgs["236x"] ?? Object.values(imgs)[0];
  const width = Number(best?.width) || undefined;
  const height = Number(best?.height) || undefined;
  let orientation: Pin["orientation"];
  if (width && height) {
    const ratio = width / height;
    orientation = ratio > 1.08 ? "landscape" : ratio < 0.92 ? "portrait" : "square";
  }

  const videoList = raw.videos?.video_list;
  const videoEntry =
    videoList?.V_720P ??
    videoList?.V_EXP7 ??
    videoList?.V_480P ??
    (videoList ? Object.values(videoList).find((v: any) => v?.url) : undefined);

  const id = String(raw.id ?? "");
  const title =
    (typeof raw.title === "string" ? raw.title : raw.title?.text) ||
    (typeof raw.grid_title === "string" ? raw.grid_title : "") ||
    "";

  return {
    id,
    url: `${BASE}/pin/${id}/`,
    title: title.trim(),
    description: (typeof raw.description === "string" ? raw.description : "").trim(),
    ...(best?.url ? { imageUrl: best.url } : {}),
    ...(width ? { width } : {}),
    ...(height ? { height } : {}),
    ...(orientation ? { orientation } : {}),
    ...(raw.dominant_color ? { dominantColor: raw.dominant_color } : {}),
    isVideo: Boolean(videoEntry || raw.is_video || raw.videos),
    ...(videoEntry?.url ? { videoUrl: videoEntry.url } : {}),
    isPromoted: Boolean(raw.is_promoted),
    ...(raw.link ? { link: raw.link } : {}),
    ...(raw.domain ? { domain: raw.domain } : {}),
    ...(raw.pinner?.username ? { pinner: raw.pinner.username } : {}),
    ...(raw.board
      ? {
          board: {
            id: raw.board.id ? String(raw.board.id) : undefined,
            name: raw.board.name,
            url: raw.board.url ? `${BASE}${raw.board.url}` : undefined,
          },
        }
      : {}),
  };
}

export function normalizeBoard(raw: any): Board | null {
  if (!raw || typeof raw !== "object" || (!raw.id && !raw.name)) return null;
  const rawUrl = typeof raw.url === "string" ? raw.url : "";
  return {
    id: String(raw.id ?? ""),
    name: String(raw.name ?? ""),
    url: rawUrl.startsWith("http") ? rawUrl : rawUrl ? `${BASE}${rawUrl}` : "",
    description: String(raw.description ?? ""),
    privacy: String(raw.privacy ?? "PUBLIC").toUpperCase(),
    pinCount: Number(raw.pin_count ?? 0),
    ...(raw.owner?.username ? { owner: raw.owner.username } : {}),
  };
}

function matchesFilter(pin: Pin, filter?: SearchFilter): boolean {
  if (!filter) return true;
  if (filter.excludePromoted && pin.isPromoted) return false;
  if (filter.onlyVideos && !pin.isVideo) return false;
  if (filter.minWidth && (pin.width ?? 0) < filter.minWidth) return false;
  if (filter.minHeight && (pin.height ?? 0) < filter.minHeight) return false;
  if (filter.orientation && pin.orientation !== filter.orientation) return false;
  if (filter.domain && !(pin.domain ?? "").toLowerCase().includes(filter.domain.toLowerCase())) {
    return false;
  }
  return true;
}

function findLocalBrowsers(explicit?: string): string[] {
  if (explicit) return [explicit];
  const local = process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local");
  const pf = process.env.ProgramFiles ?? "C:\\Program Files";
  const pf86 = process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)";

  const candidates =
    process.platform === "win32"
      ? [
          path.join(local, "imput", "Helium", "Application", "chrome.exe"),
          path.join(pf, "Google", "Chrome", "Application", "chrome.exe"),
          path.join(local, "Google", "Chrome", "Application", "chrome.exe"),
          path.join(pf, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
          path.join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
          path.join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
        ]
      : process.platform === "darwin"
        ? [
            "/Applications/Helium.app/Contents/MacOS/Helium",
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
          ]
        : ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"];

  return candidates.filter((p) => fs.existsSync(p));
}

/** Wait for the browser to release its profile lock so the profile can be reopened. */
async function waitForProfileUnlock(profileDir: string, timeoutMs = 10_000): Promise<void> {
  const lock = path.join(profileDir, process.platform === "win32" ? "lockfile" : "SingletonLock");
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      fs.lstatSync(lock);
    } catch {
      return; // no lock
    }
    try {
      fs.rmSync(lock, { force: true });
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
}

/** Chrome writes the chosen debugging port to <profile>/DevToolsActivePort when using --remote-debugging-port=0. */
async function waitForDevToolsPort(profileDir: string, child: ChildProcess, timeoutMs: number): Promise<number> {
  const file = path.join(profileDir, "DevToolsActivePort");
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        "Browser exited immediately. If that profile is already open in another window, close it and retry."
      );
    }
    try {
      const port = Number(fs.readFileSync(file, "utf8").split(/\r?\n/)[0]);
      if (port > 0) return port;
    } catch {
      // not written yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("Timed out waiting for the browser to start.");
}

export class PinterestClient {
  public readonly sessionPath: string;
  private readonly fetchFn: typeof fetch;
  private readonly allowSilentBrowserRecovery: boolean;
  private cookies: Cookie[] = [];
  private appVersion?: string;
  private username?: string;
  private updatedAt?: string;
  private lastVerifiedAt = 0;
  private recoveryInFlight: Promise<AuthEnsureResult["recoveredVia"] | null> | null = null;
  private loginState: { state: "idle" | "waiting" | "done" | "error"; message?: string; startedAt?: string } = {
    state: "idle",
  };

  constructor(opts: { homeDir?: string; fetchImpl?: typeof fetch; allowSilentBrowserRecovery?: boolean } = {}) {
    const home = opts.homeDir ?? process.env.PINTEREST_MCP_HOME ?? path.join(os.homedir(), ".pinterest-mcp");
    this.sessionPath = path.join(home, "session.json");
    this.fetchFn = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
    // Disable launching a local Chrome during unit tests with custom mocked fetch unless explicitly enabled.
    this.allowSilentBrowserRecovery = opts.allowSilentBrowserRecovery ?? !opts.fetchImpl;
    this.loadSession();
  }

  public get isAuthenticated(): boolean {
    return isAuthedCookies(this.cookies);
  }

  public get hasSavedBrowserProfile(): boolean {
    try {
      return fs.existsSync(this.browserProfileDir) && fs.readdirSync(this.browserProfileDir).length > 0;
    } catch {
      return false;
    }
  }

  public getStatus() {
    const authed = this.isAuthenticated;
    const hasProfile = this.hasSavedBrowserProfile;
    const hasEnvCreds = Boolean(process.env.PINTEREST_EMAIL && process.env.PINTEREST_PASSWORD);
    const agentGuidance = authed
      ? "Authenticated and ready for all tools (discovery, personal boards, home feed, and writes). Do not ask the user to log in."
      : hasProfile || hasEnvCreds
        ? "Currently in guest mode. Public search/discovery tools work immediately without login. For personal boards or write tools, call auth_ensure first so the MCP silently recovers the saved session before ever asking the user to log in."
        : "Currently in guest mode. Public search/discovery tools (search_pins, bulk_search_pins, curate_design_references, get_pin, get_related_pins, bulk_download_pins) work immediately without login. Only call auth_login if the user needs private boards, home feed, or saving pins.";

    return {
      authenticated: authed,
      mode: authed ? ("authenticated" as const) : ("guest" as const),
      readyForDiscovery: true,
      readyForAccountTools: authed,
      hasSavedBrowserProfile: hasProfile,
      hasCredentialEnv: hasEnvCreds,
      username: this.username,
      cookieCount: this.cookies.length,
      hasCsrfToken: this.cookies.some((c) => c.name === "csrftoken"),
      appVersion: this.appVersion,
      updatedAt: this.updatedAt,
      sessionPath: this.sessionPath,
      login: this.loginState,
      agentGuidance,
    };
  }

  private loadSession(): boolean {
    try {
      if (fs.existsSync(this.sessionPath)) {
        const data = JSON.parse(fs.readFileSync(this.sessionPath, "utf8")) as SessionData;
        if (Array.isArray(data.cookies) && data.cookies.length > 0) {
          this.cookies = data.cookies;
          this.appVersion = data.appVersion;
          this.username = data.username;
          this.updatedAt = data.updatedAt;
          return true;
        }
      }
    } catch {
      // ignore corrupt session file
    }
    if (process.env.PINTEREST_COOKIES) {
      const parsed = parseCookies(process.env.PINTEREST_COOKIES);
      if (parsed.length > 0) {
        this.cookies = parsed;
        return true;
      }
    }
    if (process.env.PINTEREST_COOKIES_FILE && fs.existsSync(process.env.PINTEREST_COOKIES_FILE)) {
      try {
        const parsed = parseCookies(fs.readFileSync(process.env.PINTEREST_COOKIES_FILE, "utf8"));
        if (parsed.length > 0) {
          this.cookies = parsed;
          return true;
        }
      } catch {
        // ignore unreadable cookie file
      }
    }
    return false;
  }

  private saveSession(): void {
    fs.mkdirSync(path.dirname(this.sessionPath), { recursive: true });
    this.updatedAt = new Date().toISOString();
    const payload: SessionData = {
      cookies: this.cookies,
      appVersion: this.appVersion,
      username: this.username,
      updatedAt: this.updatedAt,
    };
    fs.writeFileSync(this.sessionPath, JSON.stringify(payload, null, 2), { mode: 0o600 });
  }

  public logout(): { cleared: boolean; sessionPath: string } {
    this.cookies = [];
    this.appVersion = undefined;
    this.username = undefined;
    this.updatedAt = undefined;
    const existed = fs.existsSync(this.sessionPath);
    if (existed) fs.unlinkSync(this.sessionPath);
    return { cleared: existed, sessionPath: this.sessionPath };
  }

  public async importCookies(cookieInput: string) {
    const parsed = parseCookies(cookieInput);
    if (parsed.length === 0) throw new Error("No valid Pinterest cookies found.");
    this.cookies = parsed;
    this.username = undefined;
    this.saveSession();
    if (this.isAuthenticated) {
      await this.getMyProfile().catch(() => {});
    }
    return this.getStatus();
  }

  /** Dedicated browser profile so you only ever type your password once. */
  public get browserProfileDir(): string {
    return path.join(path.dirname(this.sessionPath), "browser-profile");
  }

  /** Check the saved cookies actually work against Pinterest. */
  public async verifySession(forceCheck = false): Promise<boolean> {
    if (!this.isAuthenticated) return false;
    if (!forceCheck && this.lastVerifiedAt > 0 && Date.now() - this.lastVerifiedAt < 5 * 60 * 1000) {
      return true;
    }
    try {
      const settings = await this.rawRequest("GET", "UserSettingsResource", "get", "/settings/", {}, "www/settings.js");
      const username = settings.data?.username ?? this.username;
      if (!username) return false;
      this.username = username;
      this.lastVerifiedAt = Date.now();
      this.saveSession();
      return true;
    } catch {
      this.lastVerifiedAt = 0;
      return false;
    }
  }

  /**
   * Agent-first silent authentication recovery cascade (never opens a visible window for the user):
   * 1. Reuse verified in-memory session
   * 2. Hot-reload session.json from disk (in case another process refreshed it)
   * 3. Adopt PINTEREST_COOKIES / PINTEREST_COOKIES_FILE / local ~/PinterestPersonal exports
   * 4. Silently refresh cookies headless from the persistent ~/.pinterest-mcp/browser-profile
   * 5. Optional headless credential login if PINTEREST_EMAIL + PINTEREST_PASSWORD env vars are set
   */
  public async recoverSessionSilently(opts: { executablePath?: string } = {}): Promise<AuthEnsureResult["recoveredVia"] | null> {
    if (this.recoveryInFlight) return this.recoveryInFlight;
    this.recoveryInFlight = this._recoverSessionSilently(opts).finally(() => {
      this.recoveryInFlight = null;
    });
    return this.recoveryInFlight;
  }

  private async _recoverSessionSilently(opts: { executablePath?: string }): Promise<AuthEnsureResult["recoveredVia"] | null> {
    if (await this.verifySession()) return "memory";

    // Tier 1: Hot-reload session.json from disk
    const prevCookieSig = this.cookies.map((c) => `${c.name}=${c.value}`).join(";");
    if (fs.existsSync(this.sessionPath)) {
      try {
        const data = JSON.parse(fs.readFileSync(this.sessionPath, "utf8")) as SessionData;
        if (Array.isArray(data.cookies) && isAuthedCookies(data.cookies)) {
          const nextSig = data.cookies.map((c) => `${c.name}=${c.value}`).join(";");
          if (nextSig !== prevCookieSig || !this.isAuthenticated) {
            this.cookies = data.cookies;
            this.appVersion = data.appVersion;
            this.username = data.username;
            this.updatedAt = data.updatedAt;
            if (await this.verifySession(true)) return "session-file";
          }
        }
      } catch {
        // ignore corrupt session file
      }
    }

    // Tier 2: Check env vars (PINTEREST_COOKIES / PINTEREST_COOKIES_FILE)
    const envRaw =
      process.env.PINTEREST_COOKIES ??
      (process.env.PINTEREST_COOKIES_FILE && fs.existsSync(process.env.PINTEREST_COOKIES_FILE)
        ? fs.readFileSync(process.env.PINTEREST_COOKIES_FILE, "utf8")
        : undefined);
    if (envRaw) {
      const parsed = parseCookies(envRaw);
      if (isAuthedCookies(parsed)) {
        this.cookies = parsed;
        this.appVersion = undefined;
        if (await this.verifySession(true)) return "env-cookies";
      }
    }

    // Tier 2b: Auto-discover local Pinterest session export files (e.g. ~/PinterestPersonal/pinterest-session-*.json)
    if (this.allowSilentBrowserRecovery) {
      const personalDir = path.join(os.homedir(), "PinterestPersonal");
      if (fs.existsSync(personalDir)) {
        try {
          const candidates = fs
            .readdirSync(personalDir)
            .filter((f) => f.endsWith(".json") && f.toLowerCase().includes("pinterest"))
            .map((f) => {
              const full = path.join(personalDir, f);
              return { full, mtime: fs.statSync(full).mtimeMs };
            })
            .sort((a, b) => b.mtime - a.mtime);
          for (const c of candidates.slice(0, 3)) {
            const parsed = parseCookies(fs.readFileSync(c.full, "utf8"));
            if (isAuthedCookies(parsed)) {
              this.cookies = parsed;
              this.appVersion = undefined;
              if (await this.verifySession(true)) return "local-export";
            }
          }
        } catch {
          // ignore unreadable personal export dir
        }
      }
    }

    // Tier 3: Headless silent cookie adoption & refresh from persistent ~/.pinterest-mcp/browser-profile
    if (this.allowSilentBrowserRecovery && this.hasSavedBrowserProfile) {
      const exe = findLocalBrowsers(opts.executablePath ?? process.env.PINTEREST_BROWSER)[0];
      if (exe && (await this.adoptProfileCookies(exe, this.browserProfileDir, true))) {
        if (await this.verifySession(true)) return "browser-profile";
      }
    }

    // Tier 4: Optional unattended headless credential login if env credentials are provided
    if (this.allowSilentBrowserRecovery && process.env.PINTEREST_EMAIL && process.env.PINTEREST_PASSWORD) {
      if (await this.loginHeadlessWithCredentials(process.env.PINTEREST_EMAIL, process.env.PINTEREST_PASSWORD, opts.executablePath)) {
        if (await this.verifySession(true)) return "credentials";
      }
    }

    return null;
  }

  /**
   * Agent-facing auth helper: silently ensures the best available session without bothering the user.
   * For discovery (requireAccount=false), never prompts the user. For account tools, only asks for
   * interactive auth_login if every silent recovery tier failed.
   */
  public async ensureAuth(opts: { requireAccount?: boolean; executablePath?: string } = {}): Promise<AuthEnsureResult> {
    const recoveredVia = await this.recoverSessionSilently({ executablePath: opts.executablePath });
    const authed = Boolean(recoveredVia) || this.isAuthenticated;
    const requireAccount = Boolean(opts.requireAccount);

    if (authed) {
      return {
        authenticated: true,
        mode: "authenticated",
        readyForDiscovery: true,
        readyForAccountTools: true,
        ...(recoveredVia ? { recoveredVia } : {}),
        actionNeeded: "none",
        agentGuidance: `Ready as @${this.username ?? "account"} (recovered via ${recoveredVia ?? "session"}). Proceed directly with your task.`,
        username: this.username,
        hasSavedBrowserProfile: this.hasSavedBrowserProfile,
        sessionPath: this.sessionPath,
      };
    }

    return {
      authenticated: false,
      mode: "guest",
      readyForDiscovery: true,
      readyForAccountTools: false,
      actionNeeded: requireAccount ? "call_auth_login" : "none",
      agentGuidance: requireAccount
        ? "All silent recovery paths failed and this operation requires a signed-in Pinterest account. Call auth_login once so the user can sign in, then retry."
        : "Guest mode is ready for search_pins, bulk_search_pins, curate_design_references, get_pin, get_related_pins, and bulk_download_pins. Proceed immediately without asking the user to log in.",
      hasSavedBrowserProfile: this.hasSavedBrowserProfile,
      sessionPath: this.sessionPath,
    };
  }

  /**
   * Start login in the background and return immediately (so MCP tool calls never time out).
   * Always tries silent agent recovery first unless force=true.
   */
  public async startLogin(opts: { executablePath?: string; timeoutMs?: number; force?: boolean } = {}) {
    if (!opts.force) {
      const recovered = await this.recoverSessionSilently({ executablePath: opts.executablePath });
      if (recovered) {
        this.loginState = {
          state: "done",
          message: `Restored session silently via ${recovered}${this.username ? ` as @${this.username}` : ""}.`,
        };
        return { ...this.getStatus(), recoveredVia: recovered, note: this.loginState.message };
      }
    }

    if (this.loginState.state !== "waiting") {
      this.loginState = {
        state: "waiting",
        startedAt: new Date().toISOString(),
        message:
          "Silent recovery could not find an active session. A browser window is open at pinterest.com/login. " +
          "Sign in normally (Google/Apple/email all work), then close the window. Call auth_status to confirm.",
      };
      this.login({ ...opts, skipSilentCheck: true })
        .then((r) => {
          this.loginState = { state: "done", message: `Logged in${r.username ? ` as @${r.username}` : ""}.` };
        })
        .catch((e) => {
          this.loginState = { state: "error", message: e instanceof Error ? e.message : String(e) };
        });
    }
    return this.getStatus();
  }

  /**
   * Simple login:
   * 1. Unless force=true, runs the full silent agent recovery cascade (memory, disk, env, persistent browser profile).
   * 2. Only if all silent tiers fail, opens YOUR installed Chrome/Edge/Brave (plain window, own profile folder,
   *    no automation flags) at pinterest.com/login so Google/Apple sign-in work cleanly.
   * 3. Reads and persists refreshed Pinterest cookies once signed in.
   */
  public async login(opts: { executablePath?: string; timeoutMs?: number; force?: boolean; skipSilentCheck?: boolean } = {}) {
    if (!opts.force && !opts.skipSilentCheck) {
      const recovered = await this.recoverSessionSilently({ executablePath: opts.executablePath });
      if (recovered) {
        return { ...this.getStatus(), recoveredVia: recovered, note: `Session ready via ${recovered}.` };
      }
    }

    const timeoutMs = opts.timeoutMs ?? 5 * 60 * 1000;
    const profileDir = this.browserProfileDir;
    fs.mkdirSync(profileDir, { recursive: true });
    const exe = findLocalBrowsers(opts.executablePath ?? process.env.PINTEREST_BROWSER)[0];

    if (!exe) return this.loginWithPlaywright(profileDir, timeoutMs);

    // 1. Plain visible browser window: NO remote debugging / automation while you sign in,
    //    so Google/Apple sign-in see a completely normal browser.
    console.error(
      `[pinterest-mcp] Opening ${path.basename(exe)} at pinterest.com/login.\n` +
        `[pinterest-mcp] Sign in, then CLOSE THE WINDOW to finish.`
    );
    const child = spawn(
      exe,
      [`--user-data-dir=${profileDir}`, "--no-first-run", "--no-default-browser-check", "--new-window", `${BASE}/login/`],
      { stdio: "ignore" }
    );
    const startedAt = Date.now();
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s. Close the window after signing in.`));
      }, timeoutMs);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
      child.once("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
    });
    if (Date.now() - startedAt < 3000) {
      throw new Error(
        "The browser closed immediately — that login profile is probably already open. Close that window and retry."
      );
    }
    await waitForProfileUnlock(profileDir);

    // 2. Re-open the same profile invisibly just to read the Pinterest cookies, then close it.
    if (await this.adoptProfileCookies(exe, profileDir, false)) return this.getStatus();
    throw new Error("Didn't find a logged-in Pinterest session. Run login again and finish signing in before closing.");
  }

  /**
   * Optional silent headless email/password login into the dedicated profile when PINTEREST_EMAIL & PINTEREST_PASSWORD
   * are provided in the environment. Stops cleanly without attempting to bypass any CAPTCHA/2FA challenge.
   */
  private async loginHeadlessWithCredentials(email: string, password: string, executablePath?: string): Promise<boolean> {
    const profileDir = this.browserProfileDir;
    fs.mkdirSync(profileDir, { recursive: true });
    const exe = findLocalBrowsers(executablePath ?? process.env.PINTEREST_BROWSER)[0];
    const { chromium } = await import("playwright-core");
    let ctx: Awaited<ReturnType<typeof chromium.launchPersistentContext>> | undefined;
    try {
      ctx = await chromium.launchPersistentContext(profileDir, {
        headless: true,
        ...(exe ? { executablePath: exe } : {}),
        viewport: { width: 1280, height: 800 },
      });
      const page = ctx.pages()[0] ?? (await ctx.newPage());
      await page.goto(`${BASE}/login/`, { waitUntil: "domcontentloaded", timeout: 20_000 });
      await page.waitForSelector('input[name="id"], input[type="email"]', { timeout: 8_000 });
      await page.fill('input[name="id"], input[type="email"]', email);
      await page.fill('input[name="password"], input[type="password"]', password);
      await page.click('button[type="submit"]');

      // Wait briefly for auth cookies; bail immediately if a CAPTCHA/challenge appears
      for (let i = 0; i < 15; i++) {
        const hasChallenge = await page
          .locator('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"]')
          .count()
          .catch(() => 0);
        if (hasChallenge > 0) return false;

        const cookies = await ctx.cookies([BASE, "https://pinterest.com"]).catch(() => []);
        const mapped = cookies.map((c) => ({ name: c.name, value: c.value, domain: c.domain, path: c.path }));
        if (isAuthedCookies(mapped) && mapped.some((c) => c.name === "_auth" && c.value === "1")) {
          this.cookies = mapped;
          this.appVersion = undefined;
          this.username = undefined;
          this.saveSession();
          return true;
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
      return false;
    } catch {
      return false;
    } finally {
      await ctx?.close().catch(() => {});
      await waitForProfileUnlock(profileDir);
    }
  }

  /** Launch the dedicated profile headless, optionally touch Pinterest to refresh rotating cookies, then save them. */
  private async adoptProfileCookies(exe: string, profileDir: string, refreshOnSite = false): Promise<boolean> {
    const { chromium } = await import("playwright-core");
    fs.rmSync(path.join(profileDir, "DevToolsActivePort"), { force: true });
    const child = spawn(
      exe,
      [
        `--user-data-dir=${profileDir}`,
        "--headless=new",
        "--remote-debugging-port=0",
        "--no-first-run",
        "--no-default-browser-check",
        "about:blank",
      ],
      { stdio: "ignore" }
    );
    let browser: Awaited<ReturnType<typeof chromium.connectOverCDP>> | undefined;
    try {
      const port = await waitForDevToolsPort(profileDir, child, 20_000);
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
      const ctx = browser.contexts()[0];
      if (!ctx) return false;

      if (refreshOnSite) {
        const page = ctx.pages()[0] ?? (await ctx.newPage());
        await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded", timeout: 15_000 }).catch(() => {});
        await new Promise((r) => setTimeout(r, 800));
      }

      const cookies = (await ctx.cookies([BASE, "https://pinterest.com"])).filter((c) =>
        c.domain.includes("pinterest")
      );
      const mapped = cookies.map((c) => ({ name: c.name, value: c.value, domain: c.domain, path: c.path }));
      if (!isAuthedCookies(mapped)) return false;
      this.cookies = mapped;
      this.appVersion = undefined; // re-read on next request
      this.username = undefined;
      this.lastVerifiedAt = 0;
      this.saveSession();
      await this.getMyProfile().catch(() => {});
      console.error(`[pinterest-mcp] Session restored silently${this.username ? ` as @${this.username}` : ""}.`);
      return true;
    } catch {
      return false;
    } finally {
      if (browser) {
        const cdp = await browser.newBrowserCDPSession().catch(() => undefined);
        await cdp?.send("Browser.close").catch(() => {});
        await browser.close().catch(() => {});
      }
      if (child.exitCode === null) child.kill();
      await waitForProfileUnlock(profileDir);
    }
  }

  /** Fallback when no Chrome/Edge/Brave/Helium is installed. Email login works; Google may refuse. */
  private async loginWithPlaywright(profileDir: string, timeoutMs: number) {
    const { chromium } = await import("playwright-core");
    console.error("[pinterest-mcp] No Chrome/Edge/Brave/Helium found, using Playwright Chromium (use email login).");
    const ctx = await chromium.launchPersistentContext(profileDir, { headless: false, viewport: null });
    try {
      const page = ctx.pages()[0] ?? (await ctx.newPage());
      await page.goto(`${BASE}/login/`, { waitUntil: "domcontentloaded" }).catch(() => {});
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const cookies = await ctx.cookies([BASE, "https://pinterest.com"]).catch(() => null);
        if (!cookies) throw new Error("Browser window was closed before login finished.");
        const mapped = cookies.map((c) => ({ name: c.name, value: c.value, domain: c.domain, path: c.path }));
        if (isAuthedCookies(mapped) && mapped.some((c) => c.name === "_auth" && c.value === "1")) {
          await new Promise((r) => setTimeout(r, 1500));
          this.cookies = (await ctx.cookies([BASE, "https://pinterest.com"])).map((c) => ({
            name: c.name,
            value: c.value,
            domain: c.domain,
            path: c.path,
          }));
          this.appVersion = undefined;
          this.username = undefined;
          this.saveSession();
          await this.getMyProfile().catch(() => {});
          return this.getStatus();
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
      throw new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s waiting for Pinterest login.`);
    } finally {
      await ctx.close().catch(() => {});
    }
  }

  private async ensureBootstrapped(force = false): Promise<void> {
    if (!force && this.appVersion && this.cookies.some((c) => c.name === "csrftoken")) return;
    const headers: Record<string, string> = { "User-Agent": UA, Accept: "text/html" };
    if (this.cookies.length > 0) {
      headers.Cookie = this.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
    }
    const res = await this.fetchFn(`${BASE}/`, { headers });
    const setCookies = (res.headers as any).getSetCookie?.() ?? [];
    if (setCookies.length > 0) {
      const wasAuthed = this.isAuthenticated;
      const map = new Map(this.cookies.map((c) => [c.name, c]));
      for (const raw of setCookies) {
        const pair = String(raw).split(";")[0];
        const eq = pair.indexOf("=");
        if (eq <= 0) continue;
        const name = pair.slice(0, eq).trim();
        const value = pair.slice(eq + 1).trim();
        // Never let guest homepage overwrite an authenticated _auth/_pinterest_sess
        if (wasAuthed && (name === "_auth" || name === "_pinterest_sess")) continue;
        map.set(name, { name, value });
      }
      this.cookies = Array.from(map.values());
    }
    const html = await res.text();
    this.appVersion = html.match(/"appVersion":"([^"]+)"/)?.[1] ?? this.appVersion;
  }

  private headers(sourceUrl: string, pwsHandler: string): Record<string, string> {
    const csrf = this.cookies.find((c) => c.name === "csrftoken")?.value ?? "";
    return {
      "User-Agent": UA,
      Accept: "application/json, text/javascript, */*, q=0.01",
      "X-Requested-With": "XMLHttpRequest",
      "X-APP-VERSION": this.appVersion ?? "",
      "X-CSRFToken": csrf,
      "X-Pinterest-AppState": "active",
      "X-Pinterest-Source-Url": sourceUrl,
      "X-Pinterest-PWS-Handler": pwsHandler,
      Origin: BASE,
      Referer: `${BASE}${sourceUrl}`,
      Cookie: this.cookies.map((c) => `${c.name}=${c.value}`).join("; "),
    };
  }

  private async rawRequest(
    method: "GET" | "POST",
    resource: string,
    action: "get" | "create" | "update" | "delete",
    sourceUrl: string,
    options: Record<string, unknown>,
    pwsHandler: string
  ): Promise<{ data: any; bookmark?: string }> {
    await this.ensureBootstrapped();

    const payload = JSON.stringify({ options, context: {} });
    let url = `${BASE}/resource/${resource}/${action}/`;
    const init: RequestInit = { method, headers: this.headers(sourceUrl, pwsHandler) };

    if (method === "GET") {
      const qs = new URLSearchParams({ source_url: sourceUrl, data: payload, _: String(Date.now()) });
      url = `${url}?${qs}`;
    } else {
      (init.headers as Record<string, string>)["Content-Type"] = "application/x-www-form-urlencoded";
      init.body = new URLSearchParams({ source_url: sourceUrl, data: payload }).toString();
    }

    const res = await this.fetchFn(url, init);
    const text = await res.text();
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      throw new PinterestError(`Non-JSON response (${res.status}): ${text.slice(0, 120)}`, res.status, resource);
    }

    const rr = json?.resource_response;
    if (!res.ok || rr?.status === "failure" || rr?.error) {
      const msg = rr?.error?.message ?? rr?.message ?? `Pinterest error (${res.status})`;
      throw new PinterestError(msg, Number(rr?.error?.http_status ?? res.status) || res.status, resource);
    }

    const bm = rr?.bookmark ?? rr?.data?.bookmark;
    return {
      data: rr?.data ?? json,
      bookmark: typeof bm === "string" && bm !== "-end-" ? bm : undefined,
    };
  }

  private async request(
    method: "GET" | "POST",
    resource: string,
    action: "get" | "create" | "update" | "delete",
    sourceUrl: string,
    options: Record<string, unknown>,
    pwsHandler: string
  ): Promise<{ data: any; bookmark?: string }> {
    if (method === "POST" && !this.isAuthenticated) {
      await this.recoverSessionSilently();
      if (!this.isAuthenticated) {
        throw new PinterestError("Authentication required. Call auth_ensure or auth_login first.", 401, resource);
      }
    }

    try {
      return await this.rawRequest(method, resource, action, sourceUrl, options, pwsHandler);
    } catch (err) {
      if (!(err instanceof PinterestError) || (err.status !== 401 && err.status !== 403)) {
        throw err;
      }

      // Automatic silent recovery & single retry before ever surfacing an auth failure to the agent/user
      this.lastVerifiedAt = 0;
      const recovered = await this.recoverSessionSilently();
      if (recovered) {
        await this.ensureBootstrapped(true);
        return this.rawRequest(method, resource, action, sourceUrl, options, pwsHandler);
      }

      // For read-only GETs, refresh anonymous CSRF/guest cookies and retry once cleanly in guest mode
      if (method === "GET") {
        this.cookies = this.cookies.filter((c) => c.name !== "_auth" && c.name !== "_pinterest_sess");
        this.appVersion = undefined;
        await this.ensureBootstrapped(true);
        return this.rawRequest(method, resource, action, sourceUrl, options, pwsHandler);
      }

      throw err;
    }
  }

  // --- Search & Discovery ---

  public async searchPins(query: string, opts: { limit?: number; bookmark?: string; filter?: SearchFilter } = {}) {
    const q = query.trim();
    if (!q) throw new Error("Query cannot be empty.");
    const limit = Math.max(1, Math.min(opts.limit ?? 25, 200));
    const pins: Pin[] = [];
    const seen = new Set<string>();
    let bookmark = opts.bookmark;

    for (let page = 0; page < 10 && pins.length < limit; page++) {
      const res = await this.request(
        "GET",
        "BaseSearchResource",
        "get",
        `/search/pins/?q=${encodeURIComponent(q)}&rs=typed`,
        {
          query: q,
          scope: "pins",
          page_size: Math.min(50, Math.max(25, limit)),
          rs: "typed",
          redux_normalize_feed: true,
          ...(bookmark ? { bookmarks: [bookmark] } : {}),
        },
        "www/search/[scope].js"
      );

      const list = Array.isArray(res.data?.results) ? res.data.results : [];
      for (const raw of list) {
        const pin = normalizePin(raw);
        if (!pin || seen.has(pin.id)) continue;
        seen.add(pin.id);
        if (!matchesFilter(pin, opts.filter)) continue;
        pins.push(pin);
        if (pins.length >= limit) break;
      }
      bookmark = res.bookmark;
      if (!bookmark || list.length === 0) break;
    }

    return { items: pins, bookmark, hasMore: Boolean(bookmark) };
  }

  public async bulkSearchPins(
    queries: string[],
    opts: {
      perQueryLimit?: number;
      concurrency?: number;
      filter?: SearchFilter;
      exportPath?: string;
      downloadDir?: string;
    } = {}
  ) {
    const clean = Array.from(new Set(queries.map((q) => q.trim()).filter(Boolean)));
    if (clean.length === 0) throw new Error("Provide at least one query.");
    const concurrency = Math.max(1, Math.min(opts.concurrency ?? 3, 6));
    const perQueryLimit = opts.perQueryLimit ?? 25;

    const results: Array<{ query: string; count: number; error?: string; pins: Pin[] }> = new Array(clean.length);
    let idx = 0;
    await Promise.all(
      Array.from({ length: Math.min(concurrency, clean.length) }, async () => {
        while (idx < clean.length) {
          const i = idx++;
          const q = clean[i];
          try {
            const res = await this.searchPins(q, { limit: perQueryLimit, filter: opts.filter });
            results[i] = { query: q, count: res.items.length, pins: res.items };
          } catch (e) {
            results[i] = { query: q, count: 0, error: e instanceof Error ? e.message : String(e), pins: [] };
          }
        }
      })
    );

    const seen = new Set<string>();
    const pins: Pin[] = [];
    let duplicatesRemoved = 0;
    for (const r of results) {
      for (const pin of r.pins) {
        const key = pin.imageUrl ?? pin.id;
        if (seen.has(pin.id) || seen.has(key)) {
          duplicatesRemoved++;
          continue;
        }
        seen.add(pin.id);
        seen.add(key);
        pins.push({ ...pin, query: r.query });
      }
    }

    if (opts.exportPath) {
      fs.mkdirSync(path.dirname(path.resolve(opts.exportPath)), { recursive: true });
      fs.writeFileSync(opts.exportPath, JSON.stringify({ queries: clean, count: pins.length, pins }, null, 2));
    }
    if (opts.downloadDir && pins.length > 0) {
      await this.bulkDownload(pins, opts.downloadDir);
    }

    return {
      totalQueries: clean.length,
      succeededQueries: results.filter((r) => !r.error).length,
      totalUniquePins: pins.length,
      duplicatesRemoved,
      perQuery: results.map(({ query, count, error }) => ({ query, count, ...(error ? { error } : {}) })),
      pins,
      ...(opts.exportPath ? { exportPath: path.resolve(opts.exportPath) } : {}),
      ...(opts.downloadDir ? { downloadDir: path.resolve(opts.downloadDir) } : {}),
    };
  }

  public async searchBoards(query: string, limit = 25) {
    const res = await this.request(
      "GET",
      "BaseSearchResource",
      "get",
      `/search/boards/?q=${encodeURIComponent(query)}`,
      { query, scope: "boards", page_size: Math.min(50, limit) },
      "www/search/[scope].js"
    );
    return (res.data?.results ?? []).map(normalizeBoard).filter(Boolean).slice(0, limit) as Board[];
  }

  public async searchUsers(query: string, limit = 25) {
    const res = await this.request(
      "GET",
      "BaseSearchResource",
      "get",
      `/search/users/?q=${encodeURIComponent(query)}`,
      { query, scope: "users", page_size: Math.min(50, limit) },
      "www/search/[scope].js"
    );
    return (res.data?.results ?? [])
      .filter((u: any) => u?.username)
      .slice(0, limit)
      .map((u: any) => ({
        id: String(u.id ?? ""),
        username: u.username,
        fullName: u.full_name ?? u.username,
        followerCount: Number(u.follower_count ?? 0),
        pinCount: Number(u.pin_count ?? 0),
      }));
  }

  public async getSuggestions(term: string, count = 12): Promise<string[]> {
    const res = await this.request(
      "GET",
      "AdvancedTypeaheadResource",
      "get",
      "/",
      { term, count, pin_scope: "pins" },
      "www/index.js"
    );
    const items = Array.isArray(res.data?.items) ? res.data.items : [];
    return items.map((i: any) => i.label ?? i.query).filter(Boolean);
  }

  public async getHomeFeed(limit = 25, bookmark?: string) {
    if (!this.isAuthenticated) await this.recoverSessionSilently();
    if (!this.isAuthenticated) throw new PinterestError("Login required for home feed. Call auth_ensure or auth_login first.", 401);
    const res = await this.request(
      "GET",
      "UserHomefeedResource",
      "get",
      "/",
      {
        page_size: Math.min(50, limit),
        field_set_key: "hf_grid_partner",
        in_nux: false,
        ...(bookmark ? { bookmarks: [bookmark] } : {}),
      },
      "www/index.js"
    );
    const items = (Array.isArray(res.data) ? res.data : []).map(normalizePin).filter(Boolean) as Pin[];
    return { items: items.slice(0, limit), bookmark: res.bookmark };
  }

  // --- Pins ---

  public async getPin(pinIdOrUrl: string): Promise<Pin> {
    const id = extractId(pinIdOrUrl, /\/pin\/([^/?#]+)/i);
    const res = await this.request(
      "GET",
      "PinResource",
      "get",
      `/pin/${id}/`,
      { id, field_set_key: this.isAuthenticated ? "auth_web_main_pin" : "unauth_react_main_pin" },
      "www/pin/[id].js"
    );
    const pin = normalizePin(res.data);
    if (!pin) throw new PinterestError(`Pin '${id}' not found.`, 404, "PinResource");
    return pin;
  }

  public async getRelatedPins(pinIdOrUrl: string, limit = 20): Promise<Pin[]> {
    const id = extractId(pinIdOrUrl, /\/pin\/([^/?#]+)/i);
    const res = await this.request(
      "GET",
      "RelatedModulesResource",
      "get",
      `/pin/${id}/`,
      { pin_id: id, context_pin_ids: [], page_size: Math.min(25, limit), source: "deep_linking" },
      "www/pin/[id].js"
    );
    return (Array.isArray(res.data) ? res.data : []).map(normalizePin).filter(Boolean).slice(0, limit) as Pin[];
  }

  public async savePin(pinIdOrUrl: string, boardId: string, sectionId?: string) {
    const pinId = extractId(pinIdOrUrl, /\/pin\/([^/?#]+)/i);
    const res = await this.request(
      "POST",
      "RepinResource",
      "create",
      `/pin/${pinId}/`,
      { pin_id: pinId, board_id: boardId, is_buyable_pin: false, ...(sectionId ? { section: sectionId } : {}) },
      "www/pin/[id].js"
    );
    return normalizePin(res.data) ?? { id: pinId, boardId, saved: true };
  }

  public async bulkSavePins(pinIds: string[], boardId: string, sectionId?: string) {
    const results = await Promise.all(
      pinIds.map(async (id) => {
        try {
          await this.savePin(id, boardId, sectionId);
          return { id, ok: true };
        } catch (e) {
          return { id, ok: false, error: e instanceof Error ? e.message : String(e) };
        }
      })
    );
    return { total: results.length, succeeded: results.filter((r) => r.ok).length, results };
  }

  public async createPin(opts: {
    boardId: string;
    title: string;
    imageUrl: string;
    description?: string;
    link?: string;
    sectionId?: string;
  }) {
    const res = await this.request(
      "POST",
      "PinResource",
      "create",
      "/pin-builder/",
      {
        board_id: opts.boardId,
        title: opts.title,
        description: opts.description ?? "",
        link: opts.link ?? "",
        image_url: opts.imageUrl,
        method: "scraped",
        ...(opts.sectionId ? { section: opts.sectionId } : {}),
      },
      "www/pin-builder.js"
    );
    return normalizePin(res.data) ?? res.data;
  }

  public async deletePin(pinIdOrUrl: string) {
    const id = extractId(pinIdOrUrl, /\/pin\/([^/?#]+)/i);
    await this.request("POST", "PinResource", "delete", `/pin/${id}/`, { id }, "www/pin/[id].js");
    return { id, deleted: true };
  }

  // --- Users & Boards ---

  public async getMyProfile() {
    if (!this.isAuthenticated) await this.recoverSessionSilently();
    if (!this.isAuthenticated) throw new PinterestError("Login required. Call auth_ensure or auth_login first.", 401);
    const settings = await this.request("GET", "UserSettingsResource", "get", "/settings/", {}, "www/settings.js");
    const username = settings.data?.username ?? this.username;
    if (!username) throw new PinterestError("Could not resolve logged-in username.", 401);
    this.username = username;
    this.lastVerifiedAt = Date.now();
    this.saveSession();
    return this.getUserProfile(username);
  }

  public async getUserProfile(usernameInput: string) {
    const username = usernameInput.trim().replace(/^@/, "").replace(/^https?:\/\/[^/]+\/|\/$/g, "");
    const res = await this.request(
      "GET",
      "UserResource",
      "get",
      `/${username}/`,
      { username, field_set_key: this.isAuthenticated ? "profile" : "unauth_profile" },
      "www/[username].js"
    );
    const u = res.data;
    return {
      id: String(u.id ?? ""),
      username: u.username,
      fullName: u.full_name ?? u.username,
      bio: u.about ?? "",
      followerCount: Number(u.follower_count ?? 0),
      followingCount: Number(u.following_count ?? 0),
      pinCount: Number(u.pin_count ?? 0),
      boardCount: Number(u.board_count ?? 0),
    };
  }

  public async getMyBoards(limit = 100) {
    const me = await this.getMyProfile();
    return this.getUserBoards(me.username, limit);
  }

  public async getUserBoards(usernameInput: string, limit = 50): Promise<Board[]> {
    const username = usernameInput.trim().replace(/^@/, "");
    const res = await this.request(
      "GET",
      "BoardsResource",
      "get",
      `/${username}/`,
      { username, field_set_key: "profile_grid_item", page_size: Math.min(100, limit), filter: "all" },
      "www/[username].js"
    );
    return (Array.isArray(res.data) ? res.data : []).map(normalizeBoard).filter(Boolean).slice(0, limit) as Board[];
  }

  public async getBoard(boardRef: string): Promise<Board> {
    const parsed = parseBoardRef(boardRef);
    const res = await this.request(
      "GET",
      "BoardResource",
      "get",
      parsed.slug ? `/${parsed.username}/${parsed.slug}/` : "/",
      parsed.boardId
        ? { board_id: parsed.boardId, field_set_key: "detailed" }
        : { username: parsed.username, slug: parsed.slug, field_set_key: "detailed" },
      "www/[username]/[slug].js"
    );
    const board = normalizeBoard(res.data);
    if (!board) throw new PinterestError(`Board '${boardRef}' not found.`, 404);
    return board;
  }

  public async getBoardPins(boardRef: string, limit = 50): Promise<Pin[]> {
    const board = await this.getBoard(boardRef);
    const boardUrl = board.url.replace(BASE, "") || "/";
    const pins: Pin[] = [];
    let bookmark: string | undefined;

    for (let page = 0; page < 15 && pins.length < limit; page++) {
      const res = await this.request(
        "GET",
        "BoardFeedResource",
        "get",
        boardUrl,
        {
          board_id: board.id,
          board_url: boardUrl,
          page_size: Math.min(25, limit),
          field_set_key: "react_grid_pin",
          layout: "default",
          ...(bookmark ? { bookmarks: [bookmark] } : {}),
        },
        "www/[username]/[slug].js"
      );
      const list = Array.isArray(res.data) ? res.data : [];
      for (const raw of list) {
        const pin = normalizePin(raw);
        if (pin) pins.push(pin);
        if (pins.length >= limit) break;
      }
      bookmark = res.bookmark;
      if (!bookmark || list.length === 0) break;
    }
    return pins;
  }

  public async createBoard(name: string, description = "", privacy: "PUBLIC" | "SECRET" = "PUBLIC") {
    const res = await this.request(
      "POST",
      "BoardResource",
      "create",
      "/",
      { name, description, privacy: privacy.toLowerCase(), category: "other", layout: "default" },
      "www/[username].js"
    );
    return normalizeBoard(res.data) ?? { id: "", name, privacy };
  }

  public async deleteBoard(boardId: string) {
    await this.request("POST", "BoardResource", "delete", "/", { board_id: boardId }, "www/[username]/[slug].js");
    return { boardId, deleted: true };
  }

  // --- Media Download & Design Reference Contact Sheets ---

  public async bulkDownload(
    pins: Array<{ id: string; imageUrl?: string; videoUrl?: string }>,
    outputDir: string,
    opts: { concurrency?: number; skipVideos?: boolean } = {}
  ) {
    fs.mkdirSync(outputDir, { recursive: true });
    const concurrency = Math.max(1, Math.min(opts.concurrency ?? 6, 12));
    const files: Array<string | null> = new Array(pins.length).fill(null);
    const byId: Record<string, string> = {};
    let idx = 0;

    await Promise.all(
      Array.from({ length: Math.min(concurrency, Math.max(1, pins.length)) }, async () => {
        while (idx < pins.length) {
          const i = idx++;
          const pin = pins[i];
          const url =
            !opts.skipVideos && pin.videoUrl && !pin.videoUrl.endsWith(".m3u8") ? pin.videoUrl : pin.imageUrl;
          if (!url) continue;
          try {
            const res = await this.fetchFn(url, { headers: { "User-Agent": UA, Referer: `${BASE}/` } });
            if (!res.ok) continue;
            const ext = url.split("?")[0].match(/\.(jpg|jpeg|png|webp|gif|mp4)$/i)?.[0] ?? ".jpg";
            const file = path.join(outputDir, `${pin.id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24)}${ext}`);
            fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
            files[i] = file;
            byId[pin.id] = file;
          } catch {
            // skip transient asset failure
          }
        }
      })
    );

    const saved = files.filter((f): f is string => Boolean(f));
    return { outputDir: path.resolve(outputDir), total: pins.length, downloaded: saved.length, files: saved, byId };
  }

  /**
   * Cross-disciplinary design reference curation:
   * 1. Runs deduplicated bulk search across queries (defaults to 100+ targets)
   * 2. Downloads reference images concurrently
   * 3. Writes pins.json manifest + numbered HTML contact sheets (and PNGs if a local Chromium browser is available)
   */
  public async curateDesignReferences(opts: {
    queries: string[];
    outputDir: string;
    perQueryLimit?: number;
    perSheet?: number;
    renderPng?: boolean;
    filter?: SearchFilter;
  }) {
    const outDir = path.resolve(opts.outputDir);
    const downloadsDir = path.join(outDir, "downloads");
    fs.mkdirSync(downloadsDir, { recursive: true });

    const bulk = await this.bulkSearchPins(opts.queries, {
      perQueryLimit: opts.perQueryLimit ?? 22,
      concurrency: 4,
      filter: { excludePromoted: true, ...opts.filter },
    });

    const imagePins = bulk.pins.filter((p) => !p.isVideo && p.imageUrl);
    const dl = await this.bulkDownload(imagePins, downloadsDir, { concurrency: 6, skipVideos: true });

    const queryIndexMap = new Map<string, number>();
    bulk.perQuery.forEach((q, i) => queryIndexMap.set(q.query, i));

    const items = imagePins
      .filter((p) => Boolean(dl.byId[p.id]))
      .map((p, i) => ({
        idx: i + 1,
        id: p.id,
        file: path.basename(dl.byId[p.id]),
        filePath: dl.byId[p.id],
        title: p.title,
        description: p.description,
        width: p.width,
        height: p.height,
        dominantColor: p.dominantColor,
        url: p.url,
        query: p.query ?? opts.queries[0],
        queryIndex: queryIndexMap.get(p.query ?? opts.queries[0]) ?? 0,
      }));

    const manifestPath = path.join(outDir, "pins.json");
    fs.writeFileSync(
      manifestPath,
      JSON.stringify(
        {
          queries: opts.queries,
          totalUniquePins: bulk.totalUniquePins,
          duplicatesRemoved: bulk.duplicatesRemoved,
          downloadedCount: items.length,
          items,
        },
        null,
        2
      )
    );

    const perSheet = Math.max(9, Math.min(opts.perSheet ?? 25, 36));
    const totalSheets = Math.ceil(items.length / perSheet);
    const htmlSheets: string[] = [];
    const pngSheets: string[] = [];

    for (let s = 0; s < totalSheets; s++) {
      const slice = items.slice(s * perSheet, (s + 1) * perSheet);
      if (slice.length === 0) continue;
      const htmlPath = path.join(outDir, `contact-sheet-${s + 1}.html`);
      fs.writeFileSync(htmlPath, buildContactSheetHtml(slice, s + 1, totalSheets), "utf8");
      htmlSheets.push(htmlPath);
    }

    const shouldRenderPng = opts.renderPng !== false && this.allowSilentBrowserRecovery;
    if (shouldRenderPng && htmlSheets.length > 0) {
      const exe = findLocalBrowsers(process.env.PINTEREST_BROWSER)[0] ?? findPlaywrightChromium();
      if (exe) {
        for (const htmlPath of htmlSheets) {
          const pngPath = htmlPath.replace(/\.html$/, ".png");
          const ok = await renderHtmlToPng(exe, htmlPath, pngPath);
          if (ok) pngSheets.push(pngPath);
        }
      }
    }

    return {
      outputDir: outDir,
      manifestPath,
      totalQueries: bulk.totalQueries,
      totalUniquePins: bulk.totalUniquePins,
      duplicatesRemoved: bulk.duplicatesRemoved,
      downloadedCount: items.length,
      htmlSheets,
      pngSheets,
      nextStep:
        "Inspect the numbered contact sheets visually, cull redundant/off-brief pins down to 5 job-assigned anchors " +
        "(Spatial/Grid, Color/Light, Typography, Materiality/Controls, Photography), inspect those 5 full-res files in downloads/, " +
        "then write a Property -> CSS Translation Table before coding.",
    };
  }
}

function buildContactSheetHtml(
  items: Array<{ idx: number; id: string; filePath: string; title: string; query: string; queryIndex: number }>,
  sheetIndex: number,
  totalSheets: number
): string {
  const cards = items
    .map((item) => {
      const fileUri = "file:///" + item.filePath.replace(/\\/g, "/");
      const label = (item.title || item.query || item.id).replace(/[<>&"]/g, "").slice(0, 42);
      return `<figure class="cell"><div class="thumb"><img src="${fileUri}" alt="" /><span class="idx">#${String(
        item.idx
      ).padStart(3, "0")}</span></div><figcaption><span class="cat">${item.queryIndex + 1}</span><span class="meta">${label}</span></figcaption></figure>`;
    })
    .join("\n");

  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" /><style>
*{box-sizing:border-box;margin:0;padding:0}
body{background:#141414;color:#f2f2ef;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;padding:20px;width:1400px}
header{display:flex;justify-content:space-between;align-items:baseline;padding-bottom:14px;margin-bottom:16px;border-bottom:1px solid #2e2e2e}
header h1{font-size:16px;font-weight:600;letter-spacing:.04em}
header span{font-size:12px;color:#a0a09c}
.grid{display:grid;grid-template-columns:repeat(5,1fr);gap:14px}
.cell{background:#1c1c1c;border:1px solid #2c2c2c;overflow:hidden}
.thumb{position:relative;aspect-ratio:4/3;background:#0e0e0e;overflow:hidden}
.thumb img{width:100%;height:100%;object-fit:cover;display:block}
.idx{position:absolute;top:6px;left:6px;background:rgba(14,14,14,.88);color:#fff;font-size:11px;font-weight:700;padding:2px 6px;border:1px solid rgba(255,255,255,.2)}
figcaption{display:flex;align-items:center;gap:6px;padding:7px 8px;font-size:11px;color:#c8c8c4;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cat{background:#d9381e;color:#fff;font-weight:700;padding:1px 5px;flex-shrink:0}
.meta{overflow:hidden;text-overflow:ellipsis}
</style></head><body>
<header><h1>PINTEREST CONTACT SHEET ${sheetIndex} / ${totalSheets}</h1><span>Items #${String(items[0].idx).padStart(
    3,
    "0"
  )} to #${String(items[items.length - 1].idx).padStart(3, "0")}</span></header>
<div class="grid">${cards}</div>
</body></html>`;
}

function findPlaywrightChromium(): string | undefined {
  const pwRoot = path.join(os.homedir(), "AppData", "Local", "ms-playwright");
  if (!fs.existsSync(pwRoot)) return undefined;
  try {
    for (const entry of fs.readdirSync(pwRoot).sort().reverse()) {
      if (!entry.startsWith("chromium-")) continue;
      for (const rel of ["chrome-win64/chrome.exe", "chrome-win/chrome.exe", "chrome-linux/chrome"]) {
        const p = path.join(pwRoot, entry, rel);
        if (fs.existsSync(p)) return p;
      }
    }
  } catch {
    // ignore
  }
  return undefined;
}

async function renderHtmlToPng(exe: string, htmlPath: string, pngPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(
      exe,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-sandbox",
        "--allow-file-access-from-files",
        "--window-size=1400,1260",
        `--screenshot=${pngPath}`,
        "file:///" + htmlPath.replace(/\\/g, "/"),
      ],
      { stdio: "ignore" }
    );
    const timer = setTimeout(() => {
      child.kill();
      resolve(false);
    }, 25_000);
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolve(code === 0 && fs.existsSync(pngPath));
    });
    child.once("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}

function extractId(input: string, re: RegExp): string {
  const m = input.trim().match(re);
  return m ? m[1] : input.trim();
}

function parseBoardRef(input: string): { boardId?: string; username?: string; slug?: string } {
  const s = input.trim();
  if (/^\d+$/.test(s)) return { boardId: s };
  const parts = s.replace(/^https?:\/\/[^/]+/i, "").replace(/^\/+|\/+$/g, "").split("/");
  return parts.length >= 2 ? { username: parts[0], slug: parts[1] } : { boardId: s };
}
