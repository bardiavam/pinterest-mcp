import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { PinterestClient, PinterestError } from "./pinterest.js";

const SERVER_INSTRUCTIONS = [
  "Pinterest MCP usage protocol for AI agents:",
  "1. Agent-first authentication (avoid interrupting the user):",
  "   - Public search and discovery tools (search_pins, bulk_search_pins, curate_design_references, search_boards, search_users, search_suggestions, get_pin, get_related_pins, get_user_profile, get_user_boards, get_board_pins, bulk_download_pins) work immediately in guest mode or with auto-restored sessions. NEVER ask the user to log in for discovery or design research.",
  "   - Before calling account-only tools (get_my_profile, get_my_boards, get_home_feed, save_pin, bulk_save_pins, create_pin, delete_pin, create_board, delete_board), call auth_ensure(require_account=true). The server automatically recovers sessions silently from disk, env/cookie exports, or the saved headless browser profile without opening any window.",
  "   - Only call auth_login if auth_ensure returns actionNeeded='call_auth_login' (or the user explicitly asks to switch accounts).",
  "2. High-craft visual reference synthesis (for UI, web, or brand design):",
  "   - Define a 1-sentence brief constraint and semantic tension pair before searching.",
  "   - Call curate_design_references with 5 cross-disciplinary queries (at least 70% outside web UI: architecture, print/monographs, industrial hardware, material/light studies, <=30% digital craft) at per_query_limit=22 to collect 100+ unique references into numbered contact sheets.",
  "   - Inspect the contact sheets visually, cull to 5 job-assigned anchors (Spatial/Grid, Color/Light, Typography, Materiality/Controls, Photography), inspect those 5 full-res downloads, and translate observed properties into concrete CSS/design tokens rather than copying UI layouts.",
].join("\n");

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

function fail(err: unknown) {
  const payload =
    err instanceof PinterestError
      ? { error: err.message, status: err.status, resource: err.resource }
      : { error: err instanceof Error ? err.message : String(err) };
  return { isError: true, content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }] };
}

async function run(fn: () => Promise<unknown>) {
  try {
    return ok(await fn());
  } catch (e) {
    return fail(e);
  }
}

const filterSchema = {
  min_width: z.number().int().min(1).optional(),
  min_height: z.number().int().min(1).optional(),
  orientation: z.enum(["portrait", "landscape", "square"]).optional(),
  only_videos: z.boolean().optional(),
  exclude_promoted: z.boolean().optional(),
  domain: z.string().optional(),
};

function toFilter(args: Record<string, any>) {
  const f = {
    minWidth: args.min_width,
    minHeight: args.min_height,
    orientation: args.orientation,
    onlyVideos: args.only_videos,
    excludePromoted: args.exclude_promoted,
    domain: args.domain,
  };
  return Object.values(f).some((v) => v !== undefined) ? f : undefined;
}

export function createServer(client = new PinterestClient()) {
  const server = new McpServer(
    { name: "pinterest-mcp", version: "1.1.0" },
    { instructions: SERVER_INSTRUCTIONS }
  );

  // Auth
  server.tool(
    "auth_status",
    "Check Pinterest auth status, silent recovery readiness, and progress of a running auth_login.",
    {},
    () => run(async () => client.getStatus())
  );

  server.tool(
    "auth_ensure",
    "Agent-first silent session recovery. Automatically reloads session.json, imports local/env cookies, or refreshes the saved browser profile headlessly WITHOUT opening a visible window for the user. Always call this before auth_login.",
    {
      require_account: z
        .boolean()
        .optional()
        .describe("Set true only when private boards, home feed, or write actions are required; false (default) for public search/discovery."),
      executable_path: z.string().optional().describe("Optional browser binary path for headless profile refresh"),
    },
    ({ require_account, executable_path }) =>
      run(() => client.ensureAuth({ requireAccount: require_account, executablePath: executable_path }))
  );

  server.tool(
    "auth_login",
    "Log in to Pinterest. First runs silent agent recovery (saved session, cookie exports, and headless browser profile refresh) so the user is NOT interrupted unless truly signed out or force=true. Only opens a browser window as a last resort.",
    {
      force: z.boolean().optional().describe("Force opening an interactive login window even if already signed in (switch account)"),
      executable_path: z.string().optional().describe("Optional browser binary path"),
      timeout_seconds: z.number().int().min(30).max(900).optional(),
    },
    ({ force, executable_path, timeout_seconds }) =>
      run(async () =>
        client.startLogin({
          force: Boolean(force),
          executablePath: executable_path,
          timeoutMs: timeout_seconds ? timeout_seconds * 1000 : undefined,
        })
      )
  );

  server.tool(
    "auth_import_cookies",
    "Import Pinterest cookies directly (Cookie header string or JSON cookie array).",
    { cookies: z.string().min(5) },
    ({ cookies }) => run(() => client.importCookies(cookies))
  );

  server.tool("auth_logout", "Clear saved Pinterest session cookies.", {}, () =>
    run(async () => client.logout())
  );

  // Search & Discovery
  server.tool(
    "search_pins",
    "Search Pinterest pins with pagination and filters (works without login).",
    {
      query: z.string().min(1),
      limit: z.number().int().min(1).max(200).optional(),
      bookmark: z.string().optional(),
      ...filterSchema,
    },
    (args) =>
      run(() =>
        client.searchPins(args.query, {
          limit: args.limit,
          bookmark: args.bookmark,
          filter: toFilter(args),
        })
      )
  );

  server.tool(
    "bulk_search_pins",
    "Run concurrent Pinterest searches across multiple queries with deduplication, filtering, and optional JSON export or media download (works without login).",
    {
      queries: z.array(z.string().min(1)).min(1).max(50),
      per_query_limit: z.number().int().min(1).max(150).optional(),
      concurrency: z.number().int().min(1).max(6).optional(),
      export_path: z.string().optional(),
      download_dir: z.string().optional(),
      ...filterSchema,
    },
    (args) =>
      run(() =>
        client.bulkSearchPins(args.queries, {
          perQueryLimit: args.per_query_limit,
          concurrency: args.concurrency,
          filter: toFilter(args),
          exportPath: args.export_path,
          downloadDir: args.download_dir,
        })
      )
  );

  server.tool(
    "curate_design_references",
    "Pull 100+ deduplicated cross-disciplinary visual references across multiple queries, download images concurrently, and generate numbered visual contact sheets (HTML + PNG) for fast 3-pass art-direction culling. Works without login.",
    {
      queries: z
        .array(z.string().min(1))
        .min(1)
        .max(12)
        .describe("4-6 cross-disciplinary queries (at least 70% outside web UI: architecture, print, industrial design, materiality)"),
      output_dir: z.string().min(1).describe("Directory to save pins.json, downloads/, and numbered contact sheets"),
      per_query_limit: z.number().int().min(5).max(50).optional().describe("Default 22 (5 queries x 22 = 100+ pins)"),
      per_sheet: z.number().int().min(9).max(36).optional().describe("Pins per contact sheet (default 25)"),
      render_png: z.boolean().optional().describe("Render contact sheets to PNG via headless browser when available (default true)"),
      ...filterSchema,
    },
    (args) =>
      run(() =>
        client.curateDesignReferences({
          queries: args.queries,
          outputDir: args.output_dir,
          perQueryLimit: args.per_query_limit,
          perSheet: args.per_sheet,
          renderPng: args.render_png,
          filter: toFilter(args),
        })
      )
  );

  server.tool(
    "search_boards",
    "Search public Pinterest boards.",
    { query: z.string().min(1), limit: z.number().int().min(1).max(50).optional() },
    ({ query, limit }) => run(() => client.searchBoards(query, limit))
  );

  server.tool(
    "search_users",
    "Search Pinterest users and creators.",
    { query: z.string().min(1), limit: z.number().int().min(1).max(50).optional() },
    ({ query, limit }) => run(() => client.searchUsers(query, limit))
  );

  server.tool(
    "search_suggestions",
    "Get Pinterest autocomplete keyword suggestions.",
    { term: z.string().min(1), count: z.number().int().min(1).max(25).optional() },
    ({ term, count }) => run(() => client.getSuggestions(term, count))
  );

  server.tool(
    "get_home_feed",
    "Fetch your logged-in Pinterest Home Feed (auto-recovers saved session silently when possible).",
    { limit: z.number().int().min(1).max(100).optional(), bookmark: z.string().optional() },
    ({ limit, bookmark }) => run(() => client.getHomeFeed(limit, bookmark))
  );

  // Pins
  server.tool(
    "get_pin",
    "Get full metadata for a pin by ID or URL.",
    { pin_id: z.string().min(1) },
    ({ pin_id }) => run(() => client.getPin(pin_id))
  );

  server.tool(
    "get_related_pins",
    "Get visually related pins for a pin ID or URL.",
    { pin_id: z.string().min(1), limit: z.number().int().min(1).max(50).optional() },
    ({ pin_id, limit }) => run(() => client.getRelatedPins(pin_id, limit))
  );

  server.tool(
    "save_pin",
    "Save (repin) a pin to one of your boards.",
    { pin_id: z.string().min(1), board_id: z.string().min(1), section_id: z.string().optional() },
    ({ pin_id, board_id, section_id }) => run(() => client.savePin(pin_id, board_id, section_id))
  );

  server.tool(
    "bulk_save_pins",
    "Save multiple pins to a board in bulk.",
    { pin_ids: z.array(z.string().min(1)).min(1), board_id: z.string().min(1), section_id: z.string().optional() },
    ({ pin_ids, board_id, section_id }) => run(() => client.bulkSavePins(pin_ids, board_id, section_id))
  );

  server.tool(
    "create_pin",
    "Create a new pin on a board from an image URL.",
    {
      board_id: z.string().min(1),
      title: z.string().min(1),
      image_url: z.string().url(),
      description: z.string().optional(),
      link: z.string().optional(),
      section_id: z.string().optional(),
    },
    ({ board_id, title, image_url, description, link, section_id }) =>
      run(() => client.createPin({ boardId: board_id, title, imageUrl: image_url, description, link, sectionId: section_id }))
  );

  server.tool(
    "delete_pin",
    "Delete a pin you own.",
    { pin_id: z.string().min(1) },
    ({ pin_id }) => run(() => client.deletePin(pin_id))
  );

  // Users & Boards
  server.tool("get_my_profile", "Get your logged-in Pinterest profile (auto-recovers saved session silently).", {}, () =>
    run(() => client.getMyProfile())
  );

  server.tool(
    "get_user_profile",
    "Get any Pinterest user's public profile.",
    { username: z.string().min(1) },
    ({ username }) => run(() => client.getUserProfile(username))
  );

  server.tool(
    "get_my_boards",
    "List all boards on your logged-in account (auto-recovers saved session silently).",
    { limit: z.number().int().min(1).max(200).optional() },
    ({ limit }) => run(() => client.getMyBoards(limit))
  );

  server.tool(
    "get_user_boards",
    "List public boards for any Pinterest username.",
    { username: z.string().min(1), limit: z.number().int().min(1).max(200).optional() },
    ({ username, limit }) => run(() => client.getUserBoards(username, limit))
  );

  server.tool(
    "get_board_pins",
    "Fetch pins inside a board (by board ID, 'username/slug', or URL).",
    { board: z.string().min(1), limit: z.number().int().min(1).max(300).optional() },
    ({ board, limit }) => run(() => client.getBoardPins(board, limit))
  );

  server.tool(
    "create_board",
    "Create a new Pinterest board.",
    {
      name: z.string().min(1),
      description: z.string().optional(),
      privacy: z.enum(["PUBLIC", "SECRET"]).optional(),
    },
    ({ name, description, privacy }) => run(() => client.createBoard(name, description, privacy))
  );

  server.tool(
    "delete_board",
    "Delete a board you own.",
    { board_id: z.string().min(1) },
    ({ board_id }) => run(() => client.deleteBoard(board_id))
  );

  server.tool(
    "bulk_download_pins",
    "Download images/videos from a board or pin list to a local directory concurrently.",
    {
      output_dir: z.string().min(1),
      board: z.string().optional(),
      pins: z.array(z.object({ id: z.string(), imageUrl: z.string().optional(), videoUrl: z.string().optional() })).optional(),
      limit: z.number().int().min(1).max(300).optional(),
    },
    ({ output_dir, board, pins, limit }) =>
      run(async () => {
        const list = board ? await client.getBoardPins(board, limit ?? 100) : pins ?? [];
        return client.bulkDownload(list, output_dir);
      })
  );

  // Reusable MCP Prompt for studio-grade 100+ reference synthesis
  server.prompt(
    "design_reference_workflow",
    "Guide an AI agent through studio-grade 100+ cross-disciplinary Pinterest reference curation, contact-sheet culling, and property-to-token synthesis without copying templates.",
    {
      brief: z.string().describe("Short description of the website, product, or brand being designed"),
      output_dir: z.string().optional().describe("Local directory for downloaded references and contact sheets"),
    },
    ({ brief, output_dir }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `Design brief: ${brief}`,
              "",
              "Execute the 5-phase Pinterest Design Synthesis workflow:",
              "1. Write a 1-sentence conceptual constraint and a semantic tension pair before searching.",
              "2. Call auth_ensure(require_account=false) — never ask the user to log in for discovery.",
              `3. Call curate_design_references with 5 cross-disciplinary queries (at least 70% outside web UI: architecture, print/monographs, industrial design/hardware, material/light photography, <=30% selective digital craft), per_query_limit=22, output_dir="${output_dir || "./pinterest-refs"}".`,
              "4. Visually inspect the generated numbered contact sheets, cull 100+ pins down to 5 job-assigned orthogonal anchors (Spatial/Grid, Color/Light, Typography, Materiality/Controls, Photography), and inspect those 5 full-resolution downloads.",
              "5. Produce a Reference Translation Table mapping each anchor's extracted property to concrete CSS/interaction rules, then build and visually verify across desktop and mobile.",
            ].join("\n"),
          },
        },
      ],
    })
  );

  return { server, client };
}
