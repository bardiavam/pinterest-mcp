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
    await page.goto("https://www.pinterest.com/login/", {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });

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
    attempts.push(
      { label: "Google Chrome", opts: { headless: false, channel: "chrome" } },
      { label: "Microsoft Edge", opts: { headless: false, channel: "msedge" } },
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
