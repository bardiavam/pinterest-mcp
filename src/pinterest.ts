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
  board?: { id?: string; name?: string; url?: string };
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
  private cookies: Cookie[] = [];
  private appVersion?: string;
  private username?: string;
  private updatedAt?: string;
  private loginState: { state: "idle" | "waiting" | "done" | "error"; message?: string; startedAt?: string } = {
    state: "idle",
  };

  constructor(opts: { homeDir?: string; fetchImpl?: typeof fetch } = {}) {
    const home = opts.homeDir ?? process.env.PINTEREST_MCP_HOME ?? path.join(os.homedir(), ".pinterest-mcp");
    this.sessionPath = path.join(home, "session.json");
    this.fetchFn = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.loadSession();
  }

  public get isAuthenticated(): boolean {
    return isAuthedCookies(this.cookies);
  }

  public getStatus() {
    return {
      authenticated: this.isAuthenticated,
      mode: this.isAuthenticated ? ("authenticated" as const) : ("guest" as const),
      username: this.username,
      cookieCount: this.cookies.length,
      hasCsrfToken: this.cookies.some((c) => c.name === "csrftoken"),
      appVersion: this.appVersion,
      updatedAt: this.updatedAt,
      sessionPath: this.sessionPath,
      login: this.loginState,
    };
  }

  private loadSession(): void {
    try {
      if (fs.existsSync(this.sessionPath)) {
        const data = JSON.parse(fs.readFileSync(this.sessionPath, "utf8")) as SessionData;
        if (Array.isArray(data.cookies)) {
          this.cookies = data.cookies;
          this.appVersion = data.appVersion;
          this.username = data.username;
          this.updatedAt = data.updatedAt;
          return;
        }
      }
    } catch {
      // ignore corrupt session file
    }
    if (process.env.PINTEREST_COOKIES) {
      this.cookies = parseCookies(process.env.PINTEREST_COOKIES);
    }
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
  public async verifySession(): Promise<boolean> {
    if (!this.isAuthenticated) return false;
    try {
      await this.getMyProfile();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Start login in the background and return immediately (so MCP tool calls never time out).
   * Poll `getStatus().login` / the auth_status tool to see when it's done.
   */
  public startLogin(opts: { executablePath?: string; timeoutMs?: number; force?: boolean } = {}) {
    if (this.loginState.state !== "waiting") {
      this.loginState = {
        state: "waiting",
        startedAt: new Date().toISOString(),
        message:
          "A browser window is open at pinterest.com/login. Sign in normally (Google/Apple/email all work). " +
          "When you're signed in, close the window. Then call auth_status to check.",
      };
      this.login(opts)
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
   * 1. If saved cookies still work -> done, nothing opens.
   * 2. Otherwise open YOUR installed Chrome/Edge/Brave (plain window, own profile folder,
   *    no automation flags) at pinterest.com/login. Sign in however you like.
   * 3. As soon as Pinterest marks the session logged in, cookies are saved and the window closes.
   * The browser profile is kept, so next time it's instant (already signed in -> window flashes and closes).
   */
  public async login(opts: { executablePath?: string; timeoutMs?: number; force?: boolean } = {}) {
    if (!opts.force && (await this.verifySession())) {
      return { ...this.getStatus(), note: "Already logged in — saved session is valid." };
    }

    const timeoutMs = opts.timeoutMs ?? 5 * 60 * 1000;
    const profileDir = this.browserProfileDir;
    fs.mkdirSync(profileDir, { recursive: true });
    const exe = findLocalBrowsers(opts.executablePath ?? process.env.PINTEREST_BROWSER)[0];

    if (!exe) return this.loginWithPlaywright(profileDir, timeoutMs);

    // 1. Maybe the browser profile is already signed in (instant re-login, nothing visible).
    if (!opts.force && (await this.adoptProfileCookies(exe, profileDir))) {
      return { ...this.getStatus(), note: "Restored session from saved browser profile." };
    }

    // 2. Plain visible browser window: NO remote debugging / automation while you sign in,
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

    // 3. Re-open the same profile invisibly just to read the Pinterest cookies, then close it.
    if (await this.adoptProfileCookies(exe, profileDir)) return this.getStatus();
    throw new Error("Didn't find a logged-in Pinterest session. Run login again and finish signing in before closing.");
  }

  /** Launch the dedicated profile headless, read Pinterest cookies, save them if logged in. */
  private async adoptProfileCookies(exe: string, profileDir: string): Promise<boolean> {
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
      const cookies = (await browser.contexts()[0].cookies([BASE, "https://pinterest.com"])).filter((c) =>
        c.domain.includes("pinterest")
      );
      const mapped = cookies.map((c) => ({ name: c.name, value: c.value, domain: c.domain, path: c.path }));
      if (!isAuthedCookies(mapped)) return false;
      this.cookies = mapped;
      this.appVersion = undefined; // re-read on next request
      this.username = undefined;
      this.saveSession();
      await this.getMyProfile().catch(() => {});
      console.error(`[pinterest-mcp] Logged in${this.username ? ` as @${this.username}` : ""}. Session saved.`);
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

  private async ensureBootstrapped(): Promise<void> {
    if (this.appVersion && this.cookies.some((c) => c.name === "csrftoken")) return;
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

  private async request(
    method: "GET" | "POST",
    resource: string,
    action: "get" | "create" | "update" | "delete",
    sourceUrl: string,
    options: Record<string, unknown>,
    pwsHandler: string
  ): Promise<{ data: any; bookmark?: string }> {
    if (method === "POST" && !this.isAuthenticated) {
      throw new PinterestError("Authentication required. Run login first.", 401, resource);
    }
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
        pins.push(pin);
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
    if (!this.isAuthenticated) throw new PinterestError("Login required for home feed.", 401);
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
    if (!this.isAuthenticated) throw new PinterestError("Login required.", 401);
    const settings = await this.request("GET", "UserSettingsResource", "get", "/settings/", {}, "www/settings.js");
    const username = settings.data?.username ?? this.username;
    if (!username) throw new PinterestError("Could not resolve logged-in username.", 401);
    this.username = username;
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

  // --- Media Download ---

  public async bulkDownload(pins: Array<{ id: string; imageUrl?: string; videoUrl?: string }>, outputDir: string) {
    fs.mkdirSync(outputDir, { recursive: true });
    let downloaded = 0;
    const files: string[] = [];

    for (const pin of pins) {
      const url = pin.videoUrl && !pin.videoUrl.endsWith(".m3u8") ? pin.videoUrl : pin.imageUrl;
      if (!url) continue;
      const res = await this.fetchFn(url, { headers: { "User-Agent": UA, Referer: `${BASE}/` } });
      if (!res.ok) continue;
      const ext = url.split("?")[0].match(/\.(jpg|jpeg|png|webp|gif|mp4)$/i)?.[0] ?? ".jpg";
      const file = path.join(outputDir, `${pin.id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24)}${ext}`);
      fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      files.push(file);
      downloaded++;
    }
    return { outputDir: path.resolve(outputDir), total: pins.length, downloaded, files };
  }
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
