import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { PinterestClient } from "../client/pinterest-client.js";
import { runTool } from "./helpers.js";

export function registerAuthTools(server: McpServer, client: PinterestClient): void {
  server.tool(
    "auth_status",
    "Check current Pinterest authentication state, active profile, logged-in username, cookie health, and session file path.",
    {},
    async () => runTool(async () => client.getAuthStatus())
  );

  server.tool(
    "auth_login_browser",
    "Open a visible Chrome/Edge/Chromium browser window to https://www.pinterest.com/login/ so you can sign in to your own Pinterest account (email/password, Google/Apple SSO, 2FA). Automatically saves the session cookies locally once signed in.",
    {
      profile: z.string().optional().describe("Named account profile to save into (default: active profile)"),
      timeout_seconds: z
        .number()
        .int()
        .min(30)
        .max(600)
        .optional()
        .describe("Max seconds to wait for login completion (default: 300)"),
      executable_path: z
        .string()
        .optional()
        .describe("Optional path to a local Chrome/Edge/Brave/Chromium binary"),
    },
    async ({ profile, timeout_seconds, executable_path }) =>
      runTool(async () =>
        client.loginBrowser({
          profile,
          timeoutMs: timeout_seconds ? timeout_seconds * 1000 : undefined,
          executablePath: executable_path,
        })
      )
  );

  server.tool(
    "auth_import_cookies",
    "Authenticate instantly by importing your Pinterest browser cookies. Accepts a raw Cookie header string, JSON cookie array (e.g. from Cookie-Editor / DevTools), or Netscape cookies.txt text.",
    {
      cookies: z
        .string()
        .min(5)
        .describe("Cookie header string, JSON cookie array/object, or Netscape cookies.txt contents"),
      profile: z.string().optional().describe("Named account profile to save into (default: active profile)"),
    },
    async ({ cookies, profile }) => runTool(async () => client.importCookies(cookies, profile))
  );

  server.tool(
    "auth_configure_api_v5",
    "Optionally store an official Pinterest REST API v5 OAuth bearer token on the active or specified profile.",
    {
      access_token: z.string().min(10).describe("Official Pinterest API v5 OAuth access token"),
      profile: z.string().optional().describe("Named profile to store the token in"),
    },
    async ({ access_token, profile }) =>
      runTool(async () => client.configureApiV5Token(access_token, profile))
  );

  server.tool(
    "auth_list_profiles",
    "List all saved Pinterest account profiles and see which one is currently active.",
    {},
    async () => runTool(async () => ({ profiles: client.listProfiles() }))
  );

  server.tool(
    "auth_switch_profile",
    "Switch the active Pinterest account profile (creates a fresh profile slot if it does not exist yet).",
    {
      profile: z.string().min(1).describe("Profile name to switch to (e.g. 'default', 'work', 'personal')"),
    },
    async ({ profile }) => runTool(async () => client.switchProfile(profile))
  );

  server.tool(
    "auth_logout",
    "Log out and delete saved session cookies for the active or specified profile (returns to guest mode).",
    {
      profile: z.string().optional().describe("Profile name to clear (default: active profile)"),
    },
    async ({ profile }) => runTool(async () => client.logout(profile))
  );
}
