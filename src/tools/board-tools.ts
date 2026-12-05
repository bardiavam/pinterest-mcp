import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { PinterestClient } from "../client/pinterest-client.js";
import { runTool } from "./helpers.js";

export function registerBoardTools(server: McpServer, client: PinterestClient): void {
  server.tool(
    "get_my_boards",
    "List all boards belonging to your logged-in Pinterest account (including secret boards). Requires authentication.",
    {
      limit: z.number().int().min(1).max(200).optional().describe("Max boards to return (default: 100)"),
      include_raw: z.boolean().optional().describe("Include raw Pinterest JSON"),
    },
    async ({ limit, include_raw }) =>
      runTool(async () => client.getMyBoards({ limit, includeRaw: include_raw }))
  );

  server.tool(
    "get_user_boards",
    "List public boards for any Pinterest user by username or profile URL.",
    {
      username: z.string().min(1).describe("Pinterest username (with or without @) or profile URL"),
      limit: z.number().int().min(1).max(200).optional().describe("Max boards to return (default: 50)"),
      bookmark: z.string().optional().describe("Pagination bookmark"),
      include_raw: z.boolean().optional().describe("Include raw Pinterest JSON"),
    },
    async ({ username, limit, bookmark, include_raw }) =>
      runTool(async () =>
        client.getUserBoards({ username, limit, bookmark, includeRaw: include_raw })
      )
  );

  server.tool(
    "get_board",
    "Get detailed metadata for a board by board ID, 'username/board-slug', or full Pinterest board URL.",
    {
      board: z.string().min(1).describe("Board ID, 'username/board-slug', or full Pinterest board URL"),
      include_raw: z.boolean().optional().describe("Include raw Pinterest JSON"),
    },
    async ({ board, include_raw }) => runTool(async () => client.getBoard(board, include_raw))
  );

  server.tool(
    "get_board_pins",
    "Fetch pins inside any board with automatic pagination (up to 500 pins per call).",
    {
      board: z.string().min(1).describe("Board ID, 'username/board-slug', or full Pinterest board URL"),
      limit: z.number().int().min(1).max(500).optional().describe("Max pins to fetch (default: 50, max: 500)"),
      bookmark: z.string().optional().describe("Pagination bookmark"),
      include_raw: z.boolean().optional().describe("Include raw Pinterest JSON"),
    },
    async ({ board, limit, bookmark, include_raw }) =>
      runTool(async () =>
        client.getBoardPins({ boardRef: board, limit, bookmark, includeRaw: include_raw })
      )
  );

  server.tool(
    "create_board",
    "Create a new board on your logged-in Pinterest account (public or secret). Requires authentication.",
    {
      name: z.string().min(1).describe("Board name"),
      description: z.string().optional().describe("Board description"),
      privacy: z.enum(["PUBLIC", "SECRET"]).optional().describe("Board visibility (default: PUBLIC)"),
      category: z.string().optional().describe("Optional Pinterest category slug (default: other)"),
    },
    async ({ name, description, privacy, category }) =>
      runTool(async () => client.createBoard({ name, description, privacy, category }))
  );

  server.tool(
    "edit_board",
    "Update a board's name, description, or privacy setting. Requires authentication.",
    {
      board_id: z.string().min(1).describe("Board ID to update"),
      name: z.string().optional().describe("New board name"),
      description: z.string().optional().describe("New board description"),
      privacy: z.enum(["PUBLIC", "SECRET"]).optional().describe("New privacy visibility"),
    },
    async ({ board_id, name, description, privacy }) =>
      runTool(async () => client.editBoard({ boardId: board_id, name, description, privacy }))
  );

  server.tool(
    "delete_board",
    "Permanently delete a board you own. Requires authentication.",
    {
      board_id: z.string().min(1).describe("Board ID to delete"),
    },
    async ({ board_id }) => runTool(async () => client.deleteBoard(board_id))
  );

  server.tool(
    "get_board_sections",
    "List all sections inside a board.",
    {
      board: z.string().min(1).describe("Board ID, 'username/board-slug', or board URL"),
      include_raw: z.boolean().optional().describe("Include raw Pinterest JSON"),
    },
    async ({ board, include_raw }) =>
      runTool(async () => ({ sections: await client.getBoardSections(board, include_raw) }))
  );

  server.tool(
    "create_board_section",
    "Create a new section inside one of your boards. Requires authentication.",
    {
      board_id: z.string().min(1).describe("Parent board ID"),
      title: z.string().min(1).describe("Section title"),
    },
    async ({ board_id, title }) =>
      runTool(async () => client.createBoardSection(board_id, title))
  );

  server.tool(
    "get_section_pins",
    "Fetch pins inside a specific board section with pagination.",
    {
      section_id: z.string().min(1).describe("Board section ID"),
      limit: z.number().int().min(1).max(250).optional().describe("Max pins to fetch (default: 50)"),
      bookmark: z.string().optional().describe("Pagination bookmark"),
      include_raw: z.boolean().optional().describe("Include raw Pinterest JSON"),
    },
    async ({ section_id, limit, bookmark, include_raw }) =>
      runTool(async () =>
        client.getSectionPins({ sectionId: section_id, limit, bookmark, includeRaw: include_raw })
      )
  );

  server.tool(
    "bulk_move_pins",
    "Move multiple pins you own into a target board or board section in bulk. Requires authentication.",
    {
      pin_ids: z.array(z.string().min(1)).min(1).max(100).describe("List of Pin IDs or URLs to move"),
      target_board_id: z.string().min(1).describe("Destination board ID"),
      target_section_id: z.string().optional().describe("Optional destination section ID"),
      concurrency: z.number().int().min(1).max(5).optional().describe("Parallel operations (default: 3)"),
    },
    async ({ pin_ids, target_board_id, target_section_id, concurrency }) =>
      runTool(async () =>
        client.bulkMovePins({
          pinIds: pin_ids,
          targetBoardId: target_board_id,
          targetSectionId: target_section_id,
          concurrency,
        })
      )
  );
}
