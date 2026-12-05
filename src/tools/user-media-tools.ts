import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { PinterestClient } from "../client/pinterest-client.js";
import { runTool } from "./helpers.js";

export function registerUserAndMediaTools(server: McpServer, client: PinterestClient): void {
  server.tool(
    "get_my_profile",
    "Get your own logged-in Pinterest account profile, bio, follower/following counts, and board/pin totals. Requires authentication.",
    {
      include_raw: z.boolean().optional().describe("Include raw Pinterest JSON"),
    },
    async ({ include_raw }) => runTool(async () => client.getMyProfile(include_raw))
  );

  server.tool(
    "get_user_profile",
    "Get any Pinterest user's public profile, bio, website, avatar, followers, boards, and pin count.",
    {
      username: z.string().min(1).describe("Pinterest username (with or without @) or profile URL"),
      include_raw: z.boolean().optional().describe("Include raw Pinterest JSON"),
    },
    async ({ username, include_raw }) =>
      runTool(async () => client.getUserProfile(username, include_raw))
  );

  server.tool(
    "get_user_pins",
    "List recent pins created or saved by a Pinterest user.",
    {
      username: z.string().min(1).describe("Pinterest username or profile URL"),
      limit: z.number().int().min(1).max(200).optional().describe("Max pins to fetch (default: 25)"),
      bookmark: z.string().optional().describe("Pagination bookmark"),
      include_raw: z.boolean().optional().describe("Include raw Pinterest JSON"),
    },
    async ({ username, limit, bookmark, include_raw }) =>
      runTool(async () =>
        client.getUserPins({ username, limit, bookmark, includeRaw: include_raw })
      )
  );

  server.tool(
    "follow_user",
    "Follow or unfollow a Pinterest user/creator. Requires authentication.",
    {
      user: z.string().min(1).describe("Username, profile URL, or numeric user ID"),
      unfollow: z.boolean().optional().describe("Set true to unfollow instead of follow (default: false)"),
    },
    async ({ user, unfollow }) =>
      runTool(async () => client.followUser(user, !unfollow))
  );

  server.tool(
    "download_pin_media",
    "Download the highest-resolution image (or direct video) of a single pin to a local directory.",
    {
      output_dir: z.string().min(1).describe("Local directory to save the downloaded file"),
      pin_id: z.string().optional().describe("Numeric Pin ID or URL (used to resolve media if image_url is omitted)"),
      image_url: z.string().url().optional().describe("Direct image/media URL from search results (fastest, works for guest & auth pins)"),
      prefer_video: z.boolean().optional().describe("Download video file if pin is a video pin (default: true)"),
    },
    async ({ output_dir, pin_id, image_url, prefer_video }) =>
      runTool(async () =>
        client.downloadPinMedia({
          outputDir: output_dir,
          pinId: pin_id,
          imageUrl: image_url,
          preferVideo: prefer_video,
        })
      )
  );

  server.tool(
    "bulk_download_pins",
    "Download high-resolution images/videos concurrently for an entire board, a list of pins (with imageUrl), or a list of Pin IDs, and write a manifest.json index.",
    {
      output_dir: z.string().min(1).describe("Local folder where media files and manifest.json will be saved"),
      board: z.string().optional().describe("Board ID, 'username/board-slug', or board URL to download"),
      pins: z
        .array(
          z.object({
            id: z.string().min(1),
            imageUrl: z.string().url().optional(),
            title: z.string().optional(),
          })
        )
        .optional()
        .describe("Array of pin objects (e.g. directly from search_pins / bulk_search_pins)"),
      pin_ids: z.array(z.string().min(1)).optional().describe("Array of numeric Pin IDs or URLs"),
      limit: z.number().int().min(1).max(500).optional().describe("Max pins when downloading a board (default: 100)"),
      concurrency: z.number().int().min(1).max(10).optional().describe("Parallel downloads (default: 5)"),
      prefer_video: z.boolean().optional().describe("Download video files when available (default: true)"),
    },
    async ({ output_dir, board, pins, pin_ids, limit, concurrency, prefer_video }) =>
      runTool(async () =>
        client.bulkDownloadPins({
          outputDir: output_dir,
          boardRef: board,
          pins,
          pinIds: pin_ids,
          limit,
          concurrency,
          preferVideo: prefer_video,
        })
      )
  );

  server.tool(
    "export_board",
    "Export an entire Pinterest board (metadata + pins) to a local JSON, CSV, or Markdown moodboard file.",
    {
      board: z.string().min(1).describe("Board ID, 'username/board-slug', or full board URL"),
      output_path: z.string().min(1).describe("Destination file path (.json, .csv, or .md)"),
      format: z.enum(["json", "csv", "markdown"]).optional().describe("Export format (inferred from output_path if omitted)"),
      limit: z.number().int().min(1).max(500).optional().describe("Max pins to export (default: 200)"),
    },
    async ({ board, output_path, format, limit }) =>
      runTool(async () =>
        client.exportBoard({
          boardRef: board,
          outputPath: output_path,
          format,
          limit,
        })
      )
  );
}
