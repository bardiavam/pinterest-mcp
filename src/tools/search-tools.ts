import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { PinterestClient } from "../client/pinterest-client.js";
import type { SearchFilter } from "../types.js";
import { runTool } from "./helpers.js";

const filterFields = {
  min_width: z.number().int().min(1).optional().describe("Minimum image width in pixels"),
  min_height: z.number().int().min(1).optional().describe("Minimum image height in pixels"),
  orientation: z
    .enum(["any", "portrait", "landscape", "square"])
    .optional()
    .describe("Filter pins by image orientation"),
  only_videos: z.boolean().optional().describe("Only include video pins"),
  exclude_videos: z.boolean().optional().describe("Exclude video pins"),
  exclude_promoted: z.boolean().optional().describe("Exclude promoted/sponsored pins"),
  domain: z.string().optional().describe("Filter pins whose source domain contains this substring"),
};

function buildFilter(args: {
  min_width?: number;
  min_height?: number;
  orientation?: "any" | "portrait" | "landscape" | "square";
  only_videos?: boolean;
  exclude_videos?: boolean;
  exclude_promoted?: boolean;
  domain?: string;
}): SearchFilter | undefined {
  const f: SearchFilter = {
    minWidth: args.min_width,
    minHeight: args.min_height,
    orientation: args.orientation,
    onlyVideos: args.only_videos,
    excludeVideos: args.exclude_videos,
    excludePromoted: args.exclude_promoted,
    domain: args.domain,
  };
  return Object.values(f).some((v) => v !== undefined) ? f : undefined;
}

export function registerSearchTools(server: McpServer, client: PinterestClient): void {
  server.tool(
    "search_pins",
    "Search Pinterest pins globally with automatic multi-page pagination, resolution/orientation/video/domain filtering, and cursor bookmarks. Works in both authenticated and guest modes.",
    {
      query: z.string().min(1).describe("Search query string"),
      limit: z.number().int().min(1).max(250).optional().describe("Number of pins to return (default: 25, max: 250)"),
      bookmark: z.string().optional().describe("Pagination bookmark token from a previous search_pins call"),
      include_raw: z.boolean().optional().describe("Include raw Pinterest JSON per pin (default: false)"),
      ...filterFields,
    },
    async (args) =>
      runTool(async () =>
        client.searchPins({
          query: args.query,
          limit: args.limit,
          bookmark: args.bookmark,
          filter: buildFilter(args),
          includeRaw: args.include_raw,
        })
      )
  );

  server.tool(
    "bulk_search_pins",
    "Run a high-throughput bulk Pinterest search across multiple queries concurrently with rate limiting, automatic cross-query deduplication, resolution/aspect/video filtering, and optional direct export (JSON/CSV/Markdown) or image download.",
    {
      queries: z
        .array(z.string().min(1))
        .min(1)
        .max(50)
        .describe("List of search queries to execute (up to 50)"),
      per_query_limit: z
        .number()
        .int()
        .min(1)
        .max(150)
        .optional()
        .describe("Pins to fetch per query (default: 25, max: 150)"),
      max_total_pins: z
        .number()
        .int()
        .min(1)
        .max(2000)
        .optional()
        .describe("Cap total aggregated unique pins returned"),
      concurrency: z
        .number()
        .int()
        .min(1)
        .max(6)
        .optional()
        .describe("Parallel query workers (default: 3, max: 6)"),
      deduplicate: z
        .boolean()
        .optional()
        .describe("Deduplicate pins by ID and image URL across all queries (default: true)"),
      export_path: z
        .string()
        .optional()
        .describe("Optional local file path to save all results (.json, .csv, or .md)"),
      export_format: z
        .enum(["json", "csv", "markdown"])
        .optional()
        .describe("Optional explicit export format (auto-inferred from export_path if omitted)"),
      download_dir: z
        .string()
        .optional()
        .describe("Optional local directory to download all matched pin images/videos into"),
      include_raw: z.boolean().optional().describe("Include raw Pinterest JSON per pin"),
      ...filterFields,
    },
    async (args) =>
      runTool(async () =>
        client.bulkSearchPins({
          queries: args.queries,
          perQueryLimit: args.per_query_limit,
          maxTotalPins: args.max_total_pins,
          concurrency: args.concurrency,
          deduplicate: args.deduplicate,
          filter: buildFilter(args),
          includeRaw: args.include_raw,
          exportPath: args.export_path,
          exportFormat: args.export_format,
          downloadDir: args.download_dir,
        })
      )
  );

  server.tool(
    "search_boards",
    "Search public Pinterest boards by keyword with pagination.",
    {
      query: z.string().min(1).describe("Board search query"),
      limit: z.number().int().min(1).max(150).optional().describe("Max boards to return (default: 25)"),
      bookmark: z.string().optional().describe("Pagination bookmark"),
      include_raw: z.boolean().optional().describe("Include raw Pinterest JSON"),
    },
    async ({ query, limit, bookmark, include_raw }) =>
      runTool(async () =>
        client.searchBoards({ query, limit, bookmark, includeRaw: include_raw })
      )
  );

  server.tool(
    "search_users",
    "Search Pinterest users and creators by keyword or name.",
    {
      query: z.string().min(1).describe("Creator/user search query"),
      limit: z.number().int().min(1).max(100).optional().describe("Max users to return (default: 25)"),
      bookmark: z.string().optional().describe("Pagination bookmark"),
      include_raw: z.boolean().optional().describe("Include raw Pinterest JSON"),
    },
    async ({ query, limit, bookmark, include_raw }) =>
      runTool(async () =>
        client.searchUsers({ query, limit, bookmark, includeRaw: include_raw })
      )
  );

  server.tool(
    "search_suggestions",
    "Get live Pinterest autocomplete / keyword expansion suggestions for a seed phrase — ideal for generating query lists for bulk_search_pins.",
    {
      term: z.string().min(1).describe("Seed term or partial query"),
      count: z.number().int().min(1).max(25).optional().describe("Number of suggestions (default: 12)"),
    },
    async ({ term, count }) =>
      runTool(async () => ({
        term,
        suggestions: await client.getSearchSuggestions(term, count),
      }))
  );

  server.tool(
    "get_home_feed",
    "Fetch pins from your logged-in account's personalized Pinterest Home Feed. Requires authentication.",
    {
      limit: z.number().int().min(1).max(150).optional().describe("Number of home feed pins (default: 25)"),
      bookmark: z.string().optional().describe("Pagination bookmark"),
      include_raw: z.boolean().optional().describe("Include raw Pinterest JSON"),
    },
    async ({ limit, bookmark, include_raw }) =>
      runTool(async () => client.getHomeFeed({ limit, bookmark, includeRaw: include_raw }))
  );

  server.tool(
    "get_related_pins",
    "Find visually and topically related/similar pins for a given Pin ID or Pinterest pin URL.",
    {
      pin_id: z.string().min(1).describe("Numeric Pin ID or full Pinterest pin URL"),
      limit: z.number().int().min(1).max(100).optional().describe("Number of related pins (default: 20)"),
      bookmark: z.string().optional().describe("Pagination bookmark"),
      include_raw: z.boolean().optional().describe("Include raw Pinterest JSON"),
    },
    async ({ pin_id, limit, bookmark, include_raw }) =>
      runTool(async () =>
        client.getRelatedPins({ pinId: pin_id, limit, bookmark, includeRaw: include_raw })
      )
  );

  server.tool(
    "analyze_search_trends",
    "Run a search or bulk search across one or more queries and compute trend analytics: top source domains, dominant color palette, orientation breakdown, video share, average dimensions, top creators, and frequent keywords.",
    {
      queries: z.array(z.string().min(1)).min(1).max(20).describe("One or more search queries to analyze"),
      per_query_limit: z
        .number()
        .int()
        .min(5)
        .max(100)
        .optional()
        .describe("Pins to sample per query (default: 30)"),
      ...filterFields,
    },
    async (args) =>
      runTool(async () =>
        client.analyzeSearchTrends({
          queries: args.queries,
          perQueryLimit: args.per_query_limit,
          filter: buildFilter(args),
        })
      )
  );
}
