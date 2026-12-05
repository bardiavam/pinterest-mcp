# 📌 pinterest-mcp

Minimal, fast **Pinterest MCP server & CLI client** built for AI agents — automatic silent session recovery, guest-mode discovery without nagging the user, 100+ reference contact-sheet curation, bulk search with deduplication & filters, and full board/pin management.

## Quick Start

```bash
git clone https://github.com/bardiavam/pinterest-mcp.git
cd pinterest-mcp && npm install && npm run build
node dist/cli.js login
```

## Agent-First Authentication (Minimal User Interruptions)

`pinterest-mcp` is designed so **AI agents rarely need to ask the user to log in**:

1. **Discovery works immediately without login**: `search_pins`, `bulk_search_pins`, `curate_design_references`, `search_boards`, `search_users`, `search_suggestions`, `get_pin`, `get_related_pins`, `get_user_profile`, `get_user_boards`, `get_board_pins`, and `bulk_download_pins` all work cleanly in guest mode and auto-refresh anonymous CSRF tokens on 401/403.
2. **Automatic silent recovery cascade (`auth_ensure`)**: Before any account-only tool fails or opens a browser window, the server silently tries:
   - Existing verified session in memory
   - Hot-reloading `~/.pinterest-mcp/session.json` from disk
   - Adopting `PINTEREST_COOKIES`, `PINTEREST_COOKIES_FILE`, or local `~/PinterestPersonal/pinterest-session-*.json` exports
   - Headlessly refreshing rotating Pinterest cookies from the persistent `~/.pinterest-mcp/browser-profile` (`--headless=new`)
   - Optional headless email/password sign-in when `PINTEREST_EMAIL` and `PINTEREST_PASSWORD` are set in the environment (bails cleanly if a CAPTCHA/2FA challenge appears)
3. **Interactive fallback only as a last resort**: Only if all silent tiers fail (or `force: true` is explicitly requested) does `auth_login` open your own Chrome / Edge / Brave / Helium window at `pinterest.com/login` with zero automation flags so Google/Apple sign-in work seamlessly.

### Connect to Antigravity / Claude Desktop / Cursor

```json
{
  "mcpServers": {
    "pinterest": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/pinterest-mcp/dist/cli.js"]
    }
  }
}
```

Optional unattended env variables (all optional):
- `PINTEREST_COOKIES` or `PINTEREST_COOKIES_FILE`: pre-exported cookie header or JSON cookie array
- `PINTEREST_EMAIL` and `PINTEREST_PASSWORD`: allow silent headless sign-in into the dedicated profile
- `PINTEREST_BROWSER`: explicit path to Chrome / Edge / Brave / Helium

## Tools (26) & Prompt (1)

- **Auth (5):** `auth_status`, `auth_ensure` (agent-first silent session recovery), `auth_login` (tries silent recovery first; interactive fallback only if needed), `auth_import_cookies`, `auth_logout`
- **Search, Discovery & Design Curation (7):** `search_pins`, `bulk_search_pins` (concurrent + deduplicated + optional JSON export / download), `curate_design_references` (pulls 100+ cross-disciplinary pins concurrently and builds numbered HTML + PNG visual contact sheets), `search_boards`, `search_users`, `search_suggestions`, `get_home_feed`
- **Pins (6):** `get_pin`, `get_related_pins`, `save_pin`, `bulk_save_pins`, `create_pin`, `delete_pin`
- **Users, Boards & Media (8):** `get_my_profile`, `get_user_profile`, `get_my_boards`, `get_user_boards`, `get_board_pins`, `create_board`, `delete_board`, `bulk_download_pins` (concurrent)
- **MCP Prompt (1):** `design_reference_workflow` — guides agents through studio-grade 100+ reference curation, contact-sheet culling, and property-to-token synthesis.

## Bundled Agent Skill

This repo ships with `skills/pinterest-design-synthesis/SKILL.md` (and `references/curation-framework.md`), teaching AI agents how top design studios curate 100+ cross-disciplinary references via `curate_design_references` and cull them into original design systems without copying UI templates.

## CLI

```bash
pinterest-mcp                     # Start MCP server (stdio)
pinterest-mcp ensure              # Silently recover/verify session (never opens a window)
pinterest-mcp login [--force]     # Sign in once in your browser (silent recovery first)
pinterest-mcp import-cookies      # Read cookies from stdin or --file <path>
pinterest-mcp status              # Check auth status and agent guidance
pinterest-mcp search "bauhaus"    # Quick search
pinterest-mcp logout              # Clear saved session
```

## License

[MIT](LICENSE)
