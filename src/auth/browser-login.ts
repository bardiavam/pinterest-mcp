import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CookieEntry } from "../types.js";

export interface BrowserLoginOptions {
  /** Max time to wait for the user to finish signing in (default: 5 minutes) */
  timeoutMs?: number;
  /** Optional explicit browser executable path (Chrome / Edge / Brave / Chromium) */
  executablePath?: string;
  /** Optional status logger callback (logs to stderr so stdout stays clean for MCP stdio) */
  onProgress?: (msg: string) => void;
}

export interface BrowserLoginResult {
  cookies: CookieEntry[];
  appVersion?: string;
  finalUrl: string;
}

/**
 * Opens a real visible browser window to https://www.pinterest.com/login/ so the user
 * can sign in manually with their own Pinterest account (email/password, Google/Apple SSO,
 * 2FA, etc.). Never stores passwords and never attempts to bypass login protections.
 * Once Pinterest sets an authenticated session cookie, captures the session cookies cleanly.
 */
export async function loginWithBrowser(
  options: BrowserLoginOptions = {}
): Promise<BrowserLoginResult> {
  const timeoutMs = options.timeoutMs ?? 5 * 60 * 1000;
  const log = options.onProgress ?? ((msg: string) => console.error(`[pinterest-mcp] ${msg}`));

  let chromium: typeof import("playwright-core").chromium;
  try {
    const pw = await import("playwright-core");
    chromium = pw.chromium;
  } catch (err) {
    throw new Error(
      `playwright-core is not available (${String(err)}). Use auth_import_cookies instead or reinstall dependencies.`
    );
  }

  const browser = await launchSystemBrowser(chromium, options.executablePath, log);

  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 860 },
      locale: "en-US",
    });
    const page = await context.newPage();

    log("Opening https://www.pinterest.com/login/ — please log in to your Pinterest account in the browser window...");
    await page.bringToFront().catch(() => {});
    await page.goto("https://www.pinterest.com/login/", {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    await page.bringToFront().catch(() => {});

    const deadline = Date.now() + timeoutMs;
    let authenticated = false;

    while (Date.now() < deadline) {
      if (page.isClosed()) {
        throw new Error("Browser window was closed before login completed.");
      }

      const cookies = await context.cookies("https://www.pinterest.com");
      const authCookie = cookies.find((c) => c.name === "_auth")?.value;
      const sessCookie = cookies.find((c) => c.name === "_pinterest_sess")?.value;
      const currentUrl = page.url();

      if (
        authCookie === "1" &&
        sessCookie &&
        !currentUrl.includes("/login") &&
        !currentUrl.includes("/auth")
      ) {
        authenticated = true;
        break;
      }

      await new Promise((r) => setTimeout(r, 1200));
    }

    if (!authenticated) {
      throw new Error(
        `Timed out after ${Math.round(timeoutMs / 1000)}s waiting for Pinterest login to finish.`
      );
    }

    // Give Pinterest a brief moment to settle post-login cookies
    await new Promise((r) => setTimeout(r, 1500));

    const rawCookies = await context.cookies([
      "https://www.pinterest.com",
      "https://pinterest.com",
    ]);

    const appVersion = await page
      .evaluate(() => {
        const html = document.documentElement.innerHTML;
        const m = html.match(/"appVersion":"([^"]+)"/);
        return m ? m[1] : undefined;
      })
      .catch(() => undefined);

    const finalUrl = page.url();
    const cookies: CookieEntry[] = rawCookies
      .filter((c) => c.domain.toLowerCase().includes("pinterest"))
      .map((c) => ({
        name: c.name,
        value: c.value,
        domain: c.domain,
        path: c.path,
        expires: c.expires,
        httpOnly: c.httpOnly,
        secure: c.secure,
      }));

    log(`Captured ${cookies.length} Pinterest session cookies. Closing browser...`);
    return { cookies, appVersion, finalUrl };
  } finally {
    await browser.close().catch(() => {});
  }
}

function discoverLocalChromiumPaths(): Array<{ label: string; executablePath: string }> {
  const candidates: Array<{ label: string; executablePath: string }> = [];

  if (process.env.PINTEREST_MCP_BROWSER_PATH) {
    candidates.push({
      label: "PINTEREST_MCP_BROWSER_PATH",
      executablePath: process.env.PINTEREST_MCP_BROWSER_PATH,
    });
  }

  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local");
    const programFiles = process.env.ProgramFiles ?? "C:\\Program Files";
    const programFilesX86 = process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)";

    candidates.push(
      { label: "Helium", executablePath: path.join(localAppData, "imput", "Helium", "Application", "chrome.exe") },
      { label: "Google Chrome", executablePath: path.join(programFiles, "Google", "Chrome", "Application", "chrome.exe") },
      { label: "Google Chrome (x86)", executablePath: path.join(programFilesX86, "Google", "Chrome", "Application", "chrome.exe") },
      { label: "Google Chrome (Local)", executablePath: path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe") },
      { label: "Brave", executablePath: path.join(programFiles, "BraveSoftware", "Brave-Browser", "Application", "brave.exe") },
      { label: "Brave (Local)", executablePath: path.join(localAppData, "BraveSoftware", "Brave-Browser", "Application", "brave.exe") },
      { label: "Microsoft Edge", executablePath: path.join(programFilesX86, "Microsoft", "Edge", "Application", "msedge.exe") },
      { label: "Microsoft Edge (x64)", executablePath: path.join(programFiles, "Microsoft", "Edge", "Application", "msedge.exe") },
      { label: "Vivaldi", executablePath: path.join(localAppData, "Vivaldi", "Application", "vivaldi.exe") },
      { label: "Chromium", executablePath: path.join(localAppData, "Chromium", "Application", "chrome.exe") }
    );

    // Check any cached ms-playwright Chromium installations
    const pwDir = path.join(localAppData, "ms-playwright");
    if (fs.existsSync(pwDir)) {
      const dirs = fs
        .readdirSync(pwDir)
        .filter((d) => /^chromium-\d+$/.test(d))
        .sort()
        .reverse();
      for (const d of dirs) {
        candidates.push(
          { label: `Playwright ${d}`, executablePath: path.join(pwDir, d, "chrome-win64", "chrome.exe") },
          { label: `Playwright ${d}`, executablePath: path.join(pwDir, d, "chrome-win", "chrome.exe") }
        );
      }
    }
  } else if (process.platform === "darwin") {
    candidates.push(
      { label: "Helium", executablePath: "/Applications/Helium.app/Contents/MacOS/Helium" },
      { label: "Google Chrome", executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" },
      { label: "Brave", executablePath: "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" },
      { label: "Microsoft Edge", executablePath: "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" },
      { label: "Chromium", executablePath: "/Applications/Chromium.app/Contents/MacOS/Chromium" }
    );
  } else {
    candidates.push(
      { label: "Google Chrome", executablePath: "/usr/bin/google-chrome" },
      { label: "Chromium", executablePath: "/usr/bin/chromium" },
      { label: "Chromium Browser", executablePath: "/usr/bin/chromium-browser" },
      { label: "Brave", executablePath: "/usr/bin/brave-browser" }
    );
  }

  return candidates.filter((c) => fs.existsSync(c.executablePath));
}

async function launchSystemBrowser(
  chromium: typeof import("playwright-core").chromium,
  executablePath: string | undefined,
  log: (msg: string) => void
) {
  const attempts: Array<{ label: string; opts: Parameters<typeof chromium.launch>[0] }> = [];

  if (executablePath) {
    attempts.push({
      label: `custom executable (${executablePath})`,
      opts: { headless: false, executablePath },
    });
  } else {
    for (const found of discoverLocalChromiumPaths()) {
      attempts.push({
        label: `${found.label} (${found.executablePath})`,
        opts: { headless: false, executablePath: found.executablePath },
      });
    }
    attempts.push(
      { label: "Google Chrome channel", opts: { headless: false, channel: "chrome" } },
      { label: "Microsoft Edge channel", opts: { headless: false, channel: "msedge" } },
      { label: "Playwright Chromium", opts: { headless: false } }
    );
  }

  const errors: string[] = [];
  for (const attempt of attempts) {
    try {
      log(`Launching ${attempt.label}...`);
      return await chromium.launch({
        ...attempt.opts,
        args: ["--disable-blink-features=AutomationControlled"],
      });
    } catch (err) {
      errors.push(`${attempt.label}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  throw new Error(
    `Could not launch a local browser for interactive login.\n` +
      `Tried:\n- ${errors.join("\n- ")}\n\n` +
      `Either install Chrome/Edge, pass executablePath, run 'npx playwright install chromium', ` +
      `or use 'auth_import_cookies' to import cookies directly from your browser.`
  );
}
