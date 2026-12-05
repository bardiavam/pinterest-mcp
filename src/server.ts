import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { PinterestClient } from "./client/pinterest-client.js";
import { registerAuthTools } from "./tools/auth-tools.js";
import { registerBoardTools } from "./tools/board-tools.js";
import { registerPinTools } from "./tools/pin-tools.js";
import { registerSearchTools } from "./tools/search-tools.js";
import { registerUserAndMediaTools } from "./tools/user-media-tools.js";

export const SERVER_NAME = "pinterest-mcp";
export const SERVER_VERSION = "1.0.0";

export function createPinterestMcpServer(client = new PinterestClient()): {
  server: McpServer;
  client: PinterestClient;
} {
  const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION,
  });

  // Register all 42 tools
  registerAuthTools(server, client);
  registerSearchTools(server, client);
  registerPinTools(server, client);
  registerBoardTools(server, client);
  registerUserAndMediaTools(server, client);

  // Register MCP Resources
  server.resource(
    "auth-status",
    "pinterest://status",
    {
      description: "Current Pinterest authentication mode, active profile, and cookie status.",
      mimeType: "application/json",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify(client.getAuthStatus(), null, 2),
        },
      ],
    })
  );

  server.resource(
    "my-profile",
    "pinterest://me",
    {
      description: "Logged-in Pinterest user profile (requires authenticated session).",
      mimeType: "application/json",
    },
    async (uri) => {
      const data = client.getAuthStatus().authenticated
        ? await client.getMyProfile()
        : { authenticated: false, message: "Not logged in. Run auth_login_browser or auth_import_cookies." };
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(data, null, 2),
          },
        ],
      };
    }
  );

  server.resource(
    "my-boards",
    "pinterest://me/boards",
    {
      description: "All boards belonging to your logged-in Pinterest account.",
      mimeType: "application/json",
    },
    async (uri) => {
      const data = client.getAuthStatus().authenticated
        ? await client.getMyBoards({ limit: 100 })
        : { authenticated: false, boards: [] };
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(data, null, 2),
          },
        ],
      };
    }
  );

  // Register MCP Prompts
  server.prompt(
    "moodboard-research",
    "Expand a creative brief into Pinterest search queries, run a deduplicated bulk search, analyze visual trends (colors/domains/ratios), and export a Markdown moodboard.",
    {
      topic: z.string().describe("Design theme, aesthetic, or product concept"),
      output_path: z.string().optional().describe("Optional Markdown/JSON output file path"),
    },
    ({ topic, output_path }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `Build a comprehensive Pinterest moodboard for: "${topic}".`,
              `1. Call search_suggestions for "${topic}" to discover high-signal related terms.`,
              `2. Select 5-8 complementary queries and call bulk_search_pins (with deduplicate=true, exclude_promoted=true, min_width=600${output_path ? `, export_path="${output_path}"` : ""}).`,
              `3. Call analyze_search_trends on the top queries to summarize dominant colors, orientations, top domains, and keywords.`,
              `4. Present the curated moodboard highlights with direct image URLs, color palette, and board recommendations.`,
            ].join("\n"),
          },
        },
      ],
    })
  );

  server.prompt(
    "bulk-visual-sourcing",
    "Bulk-search multiple keywords, filter high-res non-promoted pins, and either save them to a Pinterest board or download them locally.",
    {
      queries: z.string().describe("Comma-separated search queries"),
      target_board: z.string().optional().describe("Optional board name/ID to save top results into"),
      download_dir: z.string().optional().describe("Optional folder path to download high-res images"),
    },
    ({ queries, target_board, download_dir }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `Run bulk visual sourcing on Pinterest for queries: ${queries}.`,
              `1. Check auth_status first.`,
              `2. Run bulk_search_pins with exclude_promoted=true and min_width=700${download_dir ? ` and download_dir="${download_dir}"` : ""}.`,
              target_board
                ? `3. If authenticated, find or create board "${target_board}" and use bulk_save_pins to save the top curated results.`
                : `3. Summarize the best pins grouped by visual angle, with links and dimensions.`,
            ].join("\n"),
          },
        },
      ],
    })
  );

  server.prompt(
    "organize-board",
    "Inspect one of your Pinterest boards, suggest clean board sections based on pin themes, and organize pins into sections.",
    {
      board: z.string().describe("Board ID, 'username/board-slug', or board URL"),
    },
    ({ board }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `Audit and organize Pinterest board "${board}":`,
              `1. Verify auth_status, then call get_board, get_board_sections, and get_board_pins.`,
              `2. Group the pins into 3-6 coherent sections based on titles, descriptions, domains, and colors.`,
              `3. Propose the section plan clearly before calling create_board_section and bulk_move_pins.`,
            ].join("\n"),
          },
        },
      ],
    })
  );

  return { server, client };
}
