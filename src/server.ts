import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { PinterestClient, PinterestError } from "./pinterest.js";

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
  const server = new McpServer({ name: "pinterest-mcp", version: "1.0.0" });

  // Auth
  server.tool(
    "auth_status",
    "Check Pinterest login status (also shows progress of a running auth_login).",
    {},
    () => run(async () => client.getStatus())
  );

  server.tool(
    "auth_login",
    "Log in to Pinterest with the user's own account. If the saved session works, does nothing. Otherwise opens the user's " +
      "Chrome/Edge/Brave at pinterest.com/login and returns immediately; the user signs in there and then closes the window. " +
      "Tell the user to sign in, close the window, then call auth_status to confirm.",
    {
      force: z.boolean().optional().describe("Open the login window even if already logged in (switch account)"),
      executable_path: z.string().optional().describe("Optional browser binary path"),
      timeout_seconds: z.number().int().min(30).max(900).optional(),
    },
    ({ force, executable_path, timeout_seconds }) =>
      run(async () => {
        if (!force && (await client.verifySession())) {
          return { ...client.getStatus(), note: "Already logged in." };
        }
        return client.startLogin({
          force: true,
          executablePath: executable_path,
          timeoutMs: timeout_seconds ? timeout_seconds * 1000 : undefined,
        });
      })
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
    "Search Pinterest pins with pagination and filters.",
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
    "Run concurrent Pinterest searches across multiple queries with deduplication, filtering, and optional JSON export or media download.",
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
    "Fetch your logged-in Pinterest Home Feed.",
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
  server.tool("get_my_profile", "Get your logged-in Pinterest profile.", {}, () =>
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
    "List all boards on your logged-in account.",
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
    "Download images/videos from a board or pin list to a local directory.",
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

  return { server, client };
}
