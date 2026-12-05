import type { CookieEntry } from "../types.js";

/**
 * Parse cookies from any common format:
 * 1. JSON array of cookies (Cookie-Editor, EditThisCookie, Playwright storageState)
 * 2. JSON object with `{ cookies: [...] }` (Playwright storageState) or `{ name: value }` map
 * 3. Netscape HTTP Cookie File (`cookies.txt`)
 * 4. Raw `Cookie` header string (`csrftoken=abc; _pinterest_sess=xyz`)
 */
export function parseCookiesInput(input: string): CookieEntry[] {
  const trimmed = input.trim();
  if (!trimmed) return [];

  // 1 & 2: JSON format
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return normalizeCookieArray(parsed);
      }
      if (parsed && typeof parsed === "object") {
        if (Array.isArray((parsed as { cookies?: unknown }).cookies)) {
          return normalizeCookieArray((parsed as { cookies: unknown[] }).cookies);
        }
        // Key-value map: { csrftoken: "...", _pinterest_sess: "..." }
        return Object.entries(parsed)
          .filter(([, v]) => typeof v === "string" || typeof v === "number")
          .map(([name, value]) => ({
            name: name.trim(),
            value: String(value).trim(),
            domain: ".pinterest.com",
            path: "/",
          }));
      }
    } catch {
      // Fall through to other parsers
    }
  }

  // 3: Netscape cookies.txt format (tab-separated, 7 columns)
  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const netscapeEntries: CookieEntry[] = [];
  for (const line of lines) {
    if (line.startsWith("#")) continue;
    const parts = line.split("\t");
    if (parts.length >= 7) {
      const [domain, , path, secure, expires, name, ...rest] = parts;
      const value = rest.join("\t");
      if (name && (!domain || domain.includes("pinterest"))) {
        netscapeEntries.push({
          name: name.trim(),
          value: value.trim(),
          domain: domain.trim() || ".pinterest.com",
          path: path.trim() || "/",
          secure: secure.toUpperCase() === "TRUE",
          expires: Number.isFinite(Number(expires)) ? Number(expires) : undefined,
        });
      }
    }
  }
  if (netscapeEntries.length > 0) {
    return deduplicateCookies(netscapeEntries);
  }

  // 4: Raw Cookie header string (`Cookie: a=1; b=2` or `a=1; b=2`)
  const stripped = trimmed.replace(/^cookie:\s*/i, "");
  const headerEntries: CookieEntry[] = [];
  for (const pair of stripped.split(";")) {
    const eqIdx = pair.indexOf("=");
    if (eqIdx <= 0) continue;
    const name = pair.slice(0, eqIdx).trim();
    const value = pair.slice(eqIdx + 1).trim();
    if (!name) continue;
    headerEntries.push({
      name,
      value,
      domain: ".pinterest.com",
      path: "/",
    });
  }
  return deduplicateCookies(headerEntries);
}

function normalizeCookieArray(arr: unknown[]): CookieEntry[] {
  const out: CookieEntry[] = [];
  for (const item of arr) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === "string" ? rec.name.trim() : "";
    const value = rec.value !== undefined && rec.value !== null ? String(rec.value) : "";
    const domain = typeof rec.domain === "string" ? rec.domain : ".pinterest.com";
    if (!name) continue;
    if (domain && !domain.toLowerCase().includes("pinterest")) continue;
    out.push({
      name,
      value,
      domain,
      path: typeof rec.path === "string" ? rec.path : "/",
      expires:
        typeof rec.expires === "number"
          ? rec.expires
          : typeof rec.expirationDate === "number"
            ? rec.expirationDate
            : undefined,
      httpOnly: typeof rec.httpOnly === "boolean" ? rec.httpOnly : undefined,
      secure: typeof rec.secure === "boolean" ? rec.secure : undefined,
    });
  }
  return deduplicateCookies(out);
}

export function deduplicateCookies(cookies: CookieEntry[]): CookieEntry[] {
  const map = new Map<string, CookieEntry>();
  for (const cookie of cookies) {
    if (!cookie.name) continue;
    map.set(cookie.name, cookie);
  }
  return Array.from(map.values());
}

/**
 * Merge `Set-Cookie` headers returned by fetch() into an existing cookie list.
 */
export function mergeSetCookieHeaders(
  existing: CookieEntry[],
  setCookies: string[]
): CookieEntry[] {
  const map = new Map<string, CookieEntry>();
  for (const c of existing) {
    map.set(c.name, c);
  }

  for (const raw of setCookies) {
    const parts = raw.split(";").map((p) => p.trim());
    const first = parts[0];
    if (!first) continue;
    const eqIdx = first.indexOf("=");
    if (eqIdx <= 0) continue;
    const name = first.slice(0, eqIdx).trim();
    const value = first.slice(eqIdx + 1).trim();

    let domain = ".pinterest.com";
    let path = "/";
    let secure = false;
    let httpOnly = false;
    let deleted = false;

    for (const attr of parts.slice(1)) {
      const lower = attr.toLowerCase();
      if (lower.startsWith("domain=")) {
        domain = attr.slice(7).trim();
      } else if (lower.startsWith("path=")) {
        path = attr.slice(5).trim();
      } else if (lower === "secure") {
        secure = true;
      } else if (lower === "httponly") {
        httpOnly = true;
      } else if (lower.startsWith("max-age=")) {
        const age = Number(attr.slice(8).trim());
        if (Number.isFinite(age) && age <= 0) deleted = true;
      }
    }

    if (deleted || value === '""') {
      map.delete(name);
    } else {
      map.set(name, { name, value, domain, path, secure, httpOnly });
    }
  }

  return Array.from(map.values());
}

export function buildCookieHeader(cookies: CookieEntry[]): string {
  return cookies.map((c) => `${c.name}=${c.value}`).join("; ");
}

export function getCookieValue(cookies: CookieEntry[], name: string): string | undefined {
  return cookies.find((c) => c.name === name)?.value;
}

export function isAuthenticatedCookieSet(cookies: CookieEntry[]): boolean {
  const authFlag = getCookieValue(cookies, "_auth");
  const sess = getCookieValue(cookies, "_pinterest_sess");
  // Pinterest sets `_auth=1` when logged in; `_auth=0` for guest sessions.
  // Some browser cookie exports omit `_auth` if only `_pinterest_sess` is copied,
  // so treat `_auth=1` OR a long authenticated `_pinterest_sess` without `_auth=0` as authenticated.
  if (authFlag === "1") return Boolean(sess);
  if (authFlag === "0") return false;
  return Boolean(sess && sess.length > 40);
}
