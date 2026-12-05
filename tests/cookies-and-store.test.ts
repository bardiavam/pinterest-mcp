import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SessionStore, sanitizeProfileName } from "../src/auth/session-store.js";
import {
  buildCookieHeader,
  isAuthenticatedCookieSet,
  mergeSetCookieHeaders,
  parseCookiesInput,
} from "../src/utils/cookies.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pinterest-mcp-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("cookie parsing & auth detection", () => {
  it("parses raw Cookie header strings", () => {
    const cookies = parseCookiesInput("Cookie: csrftoken=abc123; _auth=1; _pinterest_sess=session_val_here");
    expect(cookies).toHaveLength(3);
    expect(buildCookieHeader(cookies)).toContain("csrftoken=abc123");
    expect(isAuthenticatedCookieSet(cookies)).toBe(true);
  });

  it("parses JSON cookie arrays and filters non-Pinterest domains", () => {
    const raw = JSON.stringify([
      { name: "csrftoken", value: "tok1", domain: ".pinterest.com", path: "/" },
      { name: "_pinterest_sess", value: "sess_xyz", domain: ".pinterest.com", path: "/" },
      { name: "_auth", value: "1", domain: ".pinterest.com", path: "/" },
      { name: "other", value: "ignore", domain: ".google.com", path: "/" },
    ]);
    const cookies = parseCookiesInput(raw);
    expect(cookies.map((c) => c.name).sort()).toEqual(["_auth", "_pinterest_sess", "csrftoken"]);
    expect(isAuthenticatedCookieSet(cookies)).toBe(true);
  });

  it("parses Playwright storageState objects", () => {
    const raw = JSON.stringify({
      cookies: [
        { name: "_auth", value: "0", domain: ".pinterest.com" },
        { name: "_pinterest_sess", value: "guest", domain: ".pinterest.com" },
      ],
    });
    const cookies = parseCookiesInput(raw);
    expect(cookies).toHaveLength(2);
    expect(isAuthenticatedCookieSet(cookies)).toBe(false);
  });

  it("parses Netscape cookies.txt format", () => {
    const netscape = [
      "# Netscape HTTP Cookie File",
      ".pinterest.com\tTRUE\t/\tTRUE\t1900000000\tcsrftoken\tcsrf_val",
      ".pinterest.com\tTRUE\t/\tTRUE\t1900000000\t_auth\t1",
      ".pinterest.com\tTRUE\t/\tTRUE\t1900000000\t_pinterest_sess\tlong_sess_val",
    ].join("\n");
    const cookies = parseCookiesInput(netscape);
    expect(cookies).toHaveLength(3);
    expect(isAuthenticatedCookieSet(cookies)).toBe(true);
  });

  it("merges Set-Cookie updates and honors deletions", () => {
    const initial = parseCookiesInput("csrftoken=old; _auth=1; _pinterest_sess=keep");
    const updated = mergeSetCookieHeaders(initial, [
      "csrftoken=new_token; Path=/; Secure",
      "temp=123; Max-Age=0",
    ]);
    expect(updated.find((c) => c.name === "csrftoken")?.value).toBe("new_token");
    expect(updated.find((c) => c.name === "temp")).toBeUndefined();
    expect(updated.find((c) => c.name === "_pinterest_sess")?.value).toBe("keep");
  });
});

describe("SessionStore multi-profile persistence", () => {
  it("sanitizes profile names and switches active profiles cleanly", () => {
    const store = new SessionStore(makeTempDir());
    expect(sanitizeProfileName(" My Work! ")).toBe("my-work-");
    expect(store.getActiveProfile()).toBe("default");

    store.save({
      profile: "work",
      username: "designer_work",
      source: "cookie-import",
      updatedAt: new Date().toISOString(),
      cookies: parseCookiesInput("csrftoken=1; _auth=1; _pinterest_sess=abc"),
    });

    store.setActiveProfile("work");
    expect(store.getActiveProfile()).toBe("work");

    const loaded = store.load();
    expect(loaded?.username).toBe("designer_work");
    expect(loaded?.cookies).toHaveLength(3);

    const profiles = store.listProfiles();
    expect(profiles.some((p) => p.profile === "work" && p.active)).toBe(true);

    expect(store.delete("work")).toBe(true);
    expect(store.load("work")).toBeNull();
  });
});
