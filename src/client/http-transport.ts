import { loginWithBrowser, type BrowserLoginOptions } from "../auth/browser-login.js";
import { SessionStore, sanitizeProfileName } from "../auth/session-store.js";
import type { AuthStatus, CookieEntry, StoredSession } from "../types.js";
import {
  buildCookieHeader,
  getCookieValue,
  isAuthenticatedCookieSet,
  mergeSetCookieHeaders,
  parseCookiesInput,
} from "../utils/cookies.js";
import { RateLimiter, withRetry } from "../utils/rate-limiter.js";

export const PINTEREST_BASE_URL = "https://www.pinterest.com";
export const PINTEREST_API_V5_URL = "https://api.pinterest.com/v5";
export const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export class PinterestApiError extends Error {
  public readonly status: number;
  public readonly resource?: string;
  public readonly code?: number | string;
  public readonly details?: unknown;

  constructor(
    message: string,
    options: { status: number; resource?: string; code?: number | string; details?: unknown }
  ) {
    super(message);
    this.name = "PinterestApiError";
    this.status = options.status;
    this.resource = options.resource;
    this.code = options.code;
    this.details = options.details;
  }
}

export interface PinterestTransportOptions {
  profile?: string;
  sessionStore?: SessionStore;
  fetchImpl?: typeof fetch;
  rateLimiter?: RateLimiter;
  userAgent?: string;
}

export interface ResourceResponse<T = unknown> {
  data: T;
  bookmark?: string;
  raw: Record<string, unknown>;
}

/**
 * Low-level Pinterest Web Resource + optional Official API v5 transport.
 * Manages cookie jars, CSRF tokens, dynamic `appVersion`, multi-profile persistence,
 * guest bootstrapping, pacing, and retries.
 */
export class PinterestTransport {
  public readonly store: SessionStore;
  public readonly limiter: RateLimiter;
  public readonly fetchFn: typeof fetch;
  public readonly userAgent: string;

  private profile: string;
  private cookies: CookieEntry[] = [];
  private appVersion?: string;
  private username?: string;
  private userId?: string;
  private fullName?: string;
  private source: StoredSession["source"] = "guest";
  private apiV5Token?: string;
  private updatedAt?: string;
  private bootstrapped = false;

  constructor(options: PinterestTransportOptions = {}) {
    this.store = options.sessionStore ?? new SessionStore();
    this.limiter = options.rateLimiter ?? new RateLimiter({ minIntervalMs: 180, maxConcurrency: 4 });
    this.fetchFn = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
    this.profile = sanitizeProfileName(options.profile ?? this.store.getActiveProfile());
    this.loadProfileIntoMemory(this.profile);
  }

  public get activeProfile(): string {
    return this.profile;
  }

  public get isAuthenticated(): boolean {
    return isAuthenticatedCookieSet(this.cookies);
  }

  public get cachedUsername(): string | undefined {
    return this.username;
  }

  public setCachedIdentity(info: { username?: string; userId?: string; fullName?: string }): void {
    let changed = false;
    if (info.username && info.username !== this.username) {
      this.username = info.username;
      changed = true;
    }
    if (info.userId && info.userId !== this.userId) {
      this.userId = info.userId;
      changed = true;
    }
    if (info.fullName && info.fullName !== this.fullName) {
      this.fullName = info.fullName;
      changed = true;
    }
    if (changed && this.isAuthenticated) {
      this.persistSession();
    }
  }

  private loadProfileIntoMemory(profile: string): void {
    this.profile = sanitizeProfileName(profile);
    const saved = this.store.load(this.profile);
    if (saved) {
      this.cookies = saved.cookies;
      this.appVersion = saved.appVersion;
      this.username = saved.username;
      this.userId = saved.userId;
      this.fullName = saved.fullName;
      this.source = saved.source;
      this.apiV5Token = saved.apiV5Token ?? process.env.PINTEREST_API_TOKEN;
      this.updatedAt = saved.updatedAt;
      this.bootstrapped = Boolean(this.appVersion && getCookieValue(this.cookies, "csrftoken"));
      return;
    }

    // Fallback: check PINTEREST_COOKIES environment variable
    const envCookies = process.env.PINTEREST_COOKIES;
    if (envCookies) {
      this.cookies = parseCookiesInput(envCookies);
      this.source = isAuthenticatedCookieSet(this.cookies) ? "cookie-import" : "guest";
    } else {
      this.cookies = [];
      this.source = "guest";
    }
    this.appVersion = undefined;
    this.username = undefined;
    this.userId = undefined;
    this.fullName = undefined;
    this.apiV5Token = process.env.PINTEREST_API_TOKEN;
    this.updatedAt = undefined;
    this.bootstrapped = false;
  }

  private persistSession(): void {
    const savedAt = new Date().toISOString();
    this.updatedAt = savedAt;
    this.store.save({
      profile: this.profile,
      cookies: this.cookies,
      appVersion: this.appVersion,
      username: this.username,
      userId: this.userId,
      fullName: this.fullName,
      source: this.source,
      apiV5Token: this.apiV5Token,
      updatedAt: savedAt,
    });
  }

  public getAuthStatus(): AuthStatus {
    const authenticated = this.isAuthenticated;
    return {
      authenticated,
      mode: authenticated ? "authenticated" : "guest",
      profile: this.profile,
      source: this.source,
      username: this.username,
      userId: this.userId,
      fullName: this.fullName,
      hasSessionCookie: Boolean(getCookieValue(this.cookies, "_pinterest_sess")),
      hasCsrfToken: Boolean(getCookieValue(this.cookies, "csrftoken")),
      hasApiV5Token: Boolean(this.apiV5Token),
      appVersion: this.appVersion,
      updatedAt: this.updatedAt,
      sessionPath: this.store.getSessionPath(this.profile),
    };
  }

  public listProfiles() {
    return this.store.listProfiles();
  }

  public switchProfile(profile: string): AuthStatus {
    const safe = this.store.setActiveProfile(profile);
    this.loadProfileIntoMemory(safe);
    return this.getAuthStatus();
  }

  public async loginInteractive(options: BrowserLoginOptions & { profile?: string } = {}): Promise<AuthStatus> {
    if (options.profile) {
      this.profile = this.store.setActiveProfile(options.profile);
    }
    const result = await loginWithBrowser(options);
    this.cookies = result.cookies;
    this.appVersion = result.appVersion ?? this.appVersion;
    this.source = "browser";
    this.username = undefined;
    this.userId = undefined;
    this.fullName = undefined;
    this.bootstrapped = Boolean(this.appVersion && getCookieValue(this.cookies, "csrftoken"));
    this.persistSession();
    return this.getAuthStatus();
  }

  public importCookies(cookieInput: string, profile?: string): AuthStatus {
    const parsed = parseCookiesInput(cookieInput);
    if (parsed.length === 0) {
      throw new Error(
        "No valid Pinterest cookies found. Provide a Cookie header string, a JSON cookie array, or a Netscape cookies.txt payload."
      );
    }
    if (profile) {
      this.profile = this.store.setActiveProfile(profile);
    }
    this.cookies = parsed;
    this.source = "cookie-import";
    this.username = undefined;
    this.userId = undefined;
    this.fullName = undefined;
    this.bootstrapped = false;
    this.persistSession();
    return this.getAuthStatus();
  }

  public configureApiV5Token(token: string, profile?: string): AuthStatus {
    if (profile) {
      this.profile = this.store.setActiveProfile(profile);
      this.loadProfileIntoMemory(this.profile);
    }
    this.apiV5Token = token.trim();
    this.persistSession();
    return this.getAuthStatus();
  }

  public logout(profile?: string): { profile: string; removed: boolean } {
    const target = sanitizeProfileName(profile ?? this.profile);
    const removed = this.store.delete(target);
    if (target === this.profile) {
      this.cookies = [];
      this.appVersion = undefined;
      this.username = undefined;
      this.userId = undefined;
      this.fullName = undefined;
      this.source = "guest";
      this.apiV5Token = undefined;
      this.updatedAt = undefined;
      this.bootstrapped = false;
    }
    return { profile: target, removed };
  }

  public requireAuth(action: string): void {
    if (!this.isAuthenticated) {
      throw new PinterestApiError(
        `Authentication required to ${action}. Run 'auth_login_browser' (or CLI 'pinterest-mcp login') or 'auth_import_cookies' first.`,
        { status: 401, code: "AUTH_REQUIRED" }
      );
    }
  }

  /**
   * Ensure we have a valid `appVersion` and `csrftoken` cookie from pinterest.com
   * without clobbering an already-authenticated user's session cookies.
   */
  public async ensureBootstrapped(force = false): Promise<void> {
    if (this.bootstrapped && !force && this.appVersion && getCookieValue(this.cookies, "csrftoken")) {
      return;
    }

    const headers: Record<string, string> = {
      "User-Agent": this.userAgent,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
    };
    if (this.cookies.length > 0) {
      headers.Cookie = buildCookieHeader(this.cookies);
    }

    const res = await this.fetchFn(`${PINTEREST_BASE_URL}/`, { headers });
    const setCookies = extractSetCookies(res);
    if (setCookies.length > 0) {
      const wasAuthed = this.isAuthenticated;
      const merged = mergeSetCookieHeaders(this.cookies, setCookies);
      // Guard: never let a homepage bootstrap downgrade an authenticated session to `_auth=0`
      if (wasAuthed && !isAuthenticatedCookieSet(merged)) {
        const csrfOnly = setCookies.filter((c) => c.toLowerCase().startsWith("csrftoken="));
        this.cookies = mergeSetCookieHeaders(this.cookies, csrfOnly);
      } else {
        this.cookies = merged;
      }
    }

    const html = await res.text();
    const versionMatch = html.match(/"appVersion":"([^"]+)"/);
    if (versionMatch?.[1]) {
      this.appVersion = versionMatch[1];
    }

    this.bootstrapped = true;
    if (this.isAuthenticated) {
      this.persistSession();
    }
  }

  public buildResourceHeaders(sourceUrl: string, pwsHandler: string): Record<string, string> {
    const csrf = getCookieValue(this.cookies, "csrftoken") ?? "";
    return {
      "User-Agent": this.userAgent,
      Accept: "application/json, text/javascript, */*, q=0.01",
      "Accept-Language": "en-US,en;q=0.9",
      "X-Requested-With": "XMLHttpRequest",
      "X-APP-VERSION": this.appVersion ?? "",
      "X-CSRFToken": csrf,
      "X-Pinterest-AppState": "active",
      "X-Pinterest-Source-Url": sourceUrl,
      "X-Pinterest-PWS-Handler": pwsHandler,
      Origin: PINTEREST_BASE_URL,
      Referer: `${PINTEREST_BASE_URL}${sourceUrl.startsWith("/") ? sourceUrl : "/"}`,
      Cookie: buildCookieHeader(this.cookies),
    };
  }

  public async getResource<T = unknown>(
    resource: string,
    sourceUrl: string,
    options: Record<string, unknown>,
    pwsHandler = "www/index.js"
  ): Promise<ResourceResponse<T>> {
    await this.ensureBootstrapped();

    const params = new URLSearchParams({
      source_url: sourceUrl,
      data: JSON.stringify({ options, context: {} }),
      _: String(Date.now()),
    });
    const url = `${PINTEREST_BASE_URL}/resource/${resource}/get/?${params.toString()}`;

    return this.executeResourceRequest<T>(resource, url, {
      method: "GET",
      headers: this.buildResourceHeaders(sourceUrl, pwsHandler),
    });
  }

  public async postResource<T = unknown>(
    resource: string,
    action: "create" | "update" | "delete",
    sourceUrl: string,
    options: Record<string, unknown>,
    pwsHandler = "www/index.js"
  ): Promise<ResourceResponse<T>> {
    this.requireAuth(`execute ${resource}/${action}`);
    await this.ensureBootstrapped();

    const url = `${PINTEREST_BASE_URL}/resource/${resource}/${action}/`;
    const body = new URLSearchParams({
      source_url: sourceUrl,
      data: JSON.stringify({ options, context: {} }),
    });

    return this.executeResourceRequest<T>(resource, url, {
      method: "POST",
      headers: {
        ...this.buildResourceHeaders(sourceUrl, pwsHandler),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
    });
  }

  private async executeResourceRequest<T>(
    resource: string,
    url: string,
    init: RequestInit
  ): Promise<ResourceResponse<T>> {
    return this.limiter.schedule(() =>
      withRetry(async () => {
        const res = await this.fetchFn(url, init);
        const setCookies = extractSetCookies(res);
        if (setCookies.length > 0) {
          this.cookies = mergeSetCookieHeaders(this.cookies, setCookies);
        }

        const text = await res.text();
        let json: Record<string, unknown>;
        try {
          json = JSON.parse(text) as Record<string, unknown>;
        } catch {
          throw new PinterestApiError(
            `Pinterest returned non-JSON response (${res.status}) for ${resource}: ${text.slice(0, 160)}`,
            { status: res.status, resource }
          );
        }

        const rr = json.resource_response as Record<string, unknown> | undefined;
        const rrError = rr?.error as Record<string, unknown> | undefined;
        const rrStatus = rr?.status;

        if (!res.ok || rrStatus === "failure" || rrError) {
          const msg =
            (typeof rrError?.message === "string" && rrError.message) ||
            (typeof rr?.message === "string" && rr.message) ||
            `Pinterest request failed (${res.status}) on ${resource}`;
          throw new PinterestApiError(msg, {
            status: Number(rrError?.http_status ?? res.status) || res.status,
            resource,
            code: (rrError?.code ?? rrError?.api_error_code) as number | string | undefined,
            details: rrError ?? rr,
          });
        }

        const rawBookmark =
          (typeof rr?.bookmark === "string" ? rr.bookmark : undefined) ??
          ((rr?.data as Record<string, unknown> | undefined)?.bookmark as string | undefined);
        const bookmark = rawBookmark && rawBookmark !== "-end-" ? rawBookmark : undefined;

        return {
          data: (rr?.data ?? json) as T,
          bookmark,
          raw: json,
        };
      })
    );
  }

  /**
   * Optional helper for Official Pinterest REST API v5 calls when `apiV5Token` is configured.
   */
  public async apiV5Request<T = unknown>(
    endpoint: string,
    init: RequestInit = {}
  ): Promise<T> {
    if (!this.apiV5Token) {
      throw new PinterestApiError(
        "Pinterest Official API v5 token not configured. Use auth_configure_api_v5 or set PINTEREST_API_TOKEN.",
        { status: 401, code: "API_V5_TOKEN_MISSING" }
      );
    }
    const url = `${PINTEREST_API_V5_URL}${endpoint.startsWith("/") ? endpoint : `/${endpoint}`}`;
    const res = await this.fetchFn(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.apiV5Token}`,
        "Content-Type": "application/json",
        ...(init.headers as Record<string, string> | undefined),
      },
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : {};
    if (!res.ok) {
      throw new PinterestApiError(
        (json as { message?: string }).message ?? `Pinterest API v5 error (${res.status})`,
        { status: res.status, resource: endpoint, details: json }
      );
    }
    return json as T;
  }
}

function extractSetCookies(res: Response): string[] {
  const headers = res.headers as Headers & { getSetCookie?: () => string[] };
  if (typeof headers.getSetCookie === "function") {
    return headers.getSetCookie();
  }
  const single = res.headers.get("set-cookie");
  return single ? [single] : [];
}
