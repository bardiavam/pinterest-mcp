import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { PinterestClient } from "../client/pinterest-client.js";
import { runTool } from "./helpers.js";

export function registerPinTools(server: McpServer, client: PinterestClient): void {
  server.tool(
    "get_pin",
    "Get full details of a Pinterest pin by ID or URL, including all image resolutions, video stream URL, title, description, dominant color, pinner, board, and save counts.",
    {
      pin_id: z.string().min(1).describe("Pin ID or Pinterest pin URL"),
      include_raw: z.boolean().optional().describe("Include full raw Pinterest JSON payload"),
    },
    async ({ pin_id, include_raw }) => runTool(async () => client.getPin(pin_id, include_raw))
  );

  server.tool(
    "save_pin",
    "Save (repin) an existing Pinterest pin to one of your boards (and optional board section). Requires authentication.",
    {
      pin_id: z.string().min(1).describe("Pin ID or Pinterest pin URL to save"),
      board_id: z.string().min(1).describe("Target board ID from your account"),
      section_id: z.string().optional().describe("Optional target board section ID"),
      title: z.string().optional().describe("Optional custom title override"),
      description: z.string().optional().describe("Optional custom description override"),
      link: z.string().optional().describe("Optional destination URL override"),
    },
    async ({ pin_id, board_id, section_id, title, description, link }) =>
      runTool(async () =>
        client.savePin({
          pinId: pin_id,
          boardId: board_id,
          sectionId: section_id,
          title,
          description,
          link,
        })
      )
  );

  server.tool(
    "bulk_save_pins",
    "Save (repin) multiple pins in bulk to a target board (and optional section) with per-pin error isolation. Requires authentication.",
    {
      pin_ids: z.array(z.string().min(1)).min(1).max(100).describe("List of Pin IDs or URLs to save"),
      board_id: z.string().min(1).describe("Target board ID"),
      section_id: z.string().optional().describe("Optional target section ID"),
      concurrency: z.number().int().min(1).max(5).optional().describe("Parallel saves (default: 3)"),
    },
    async ({ pin_ids, board_id, section_id, concurrency }) =>
      runTool(async () =>
        client.bulkSavePins({
          pinIds: pin_ids,
          boardId: board_id,
          sectionId: section_id,
          concurrency,
        })
      )
  );

  server.tool(
    "create_pin",
    "Create a brand new pin on one of your boards from either a remote image URL or a local image file upload. Requires authentication.",
    {
      board_id: z.string().min(1).describe("Target board ID"),
      title: z.string().min(1).describe("Pin title"),
      description: z.string().optional().describe("Pin description"),
      link: z.string().optional().describe("Destination source URL"),
      alt_text: z.string().optional().describe("Accessibility alt text"),
      image_url: z.string().url().optional().describe("Public image URL to pin"),
      image_path: z.string().optional().describe("Local image file path to upload directly to Pinterest"),
      section_id: z.string().optional().describe("Optional board section ID"),
    },
    async ({ board_id, title, description, link, alt_text, image_url, image_path, section_id }) =>
      runTool(async () =>
        client.createPin({
          boardId: board_id,
          title,
          description,
          link,
          altText: alt_text,
          imageUrl: image_url,
          imagePath: image_path,
          sectionId: section_id,
        })
      )
  );

  server.tool(
    "edit_pin",
    "Edit metadata or move a pin you own to another board/section. Requires authentication.",
    {
      pin_id: z.string().min(1).describe("Pin ID or URL"),
      board_id: z.string().optional().describe("New board ID to move pin into"),
      section_id: z.string().optional().describe("New board section ID"),
      title: z.string().optional().describe("Updated title"),
      description: z.string().optional().describe("Updated description"),
      link: z.string().optional().describe("Updated destination URL"),
      alt_text: z.string().optional().describe("Updated alt text"),
    },
    async ({ pin_id, board_id, section_id, title, description, link, alt_text }) =>
      runTool(async () =>
        client.editPin({
          pinId: pin_id,
          boardId: board_id,
          sectionId: section_id,
          title,
          description,
          link,
          altText: alt_text,
        })
      )
  );

  server.tool(
    "delete_pin",
    "Permanently delete a pin you own. Requires authentication.",
    {
      pin_id: z.string().min(1).describe("Pin ID or URL to delete"),
    },
    async ({ pin_id }) => runTool(async () => client.deletePin(pin_id))
  );

  server.tool(
    "react_pin",
    "React (love/heart) or remove reaction on a pin. Requires authentication.",
    {
      pin_id: z.string().min(1).describe("Pin ID or URL"),
      reaction_type: z.number().int().min(1).max(20).optional().describe("Reaction ID (default: 1 = Love)"),
      remove: z.boolean().optional().describe("Set true to remove the reaction instead of adding"),
    },
    async ({ pin_id, reaction_type, remove }) =>
      runTool(async () =>
        client.reactPin({ pinId: pin_id, reactionType: reaction_type, remove })
      )
  );

  server.tool(
    "get_pin_comments",
    "List comments on a Pinterest pin.",
    {
      pin_id: z.string().min(1).describe("Pin ID or URL"),
      limit: z.number().int().min(1).max(100).optional().describe("Max comments to fetch (default: 20)"),
      bookmark: z.string().optional().describe("Pagination bookmark"),
    },
    async ({ pin_id, limit, bookmark }) =>
      runTool(async () => client.getPinComments({ pinId: pin_id, limit, bookmark }))
  );

  server.tool(
    "add_pin_comment",
    "Post a comment on a Pinterest pin. Requires authentication.",
    {
      pin_id: z.string().min(1).describe("Pin ID or URL"),
      text: z.string().min(1).describe("Comment text"),
    },
    async ({ pin_id, text }) => runTool(async () => client.addPinComment(pin_id, text))
  );
}
