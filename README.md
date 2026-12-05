# 📌 pinterest-mcp

Minimal, fast **Pinterest MCP server & CLI client** — log in with your own account via a real browser window, bulk search with deduplication & filters, manage boards/pins, and download media.

## Quick Start

```bash
# 1. Log in (opens your browser to pinterest.com/login, saves cookies, closes browser)
npx -y github:bardiavam/pinterest-mcp login

# 2. Or clone & build locally
git clone https://github.com/bardiavam/pinterest-mcp.git
cd pinterest-mcp && npm install && npm run build
```

### Connect to Antigravity / Claude Desktop / Cursor

```json
{
  "mcpServers": {
    "pinterest": {
      "command": "npx",
      "args": ["-y", "github:bardiavam/pinterest-mcp"]
    }
  }
}
```

Or point directly to a local build:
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

## Tools (24)

- **Auth (4):** `auth_status`, `auth_login` (launches real browser window, saves cookies, closes), `auth_import_cookies`, `auth_logout`
- **Search & Feed (6):** `search_pins`, `bulk_search_pins` (concurrent + deduplicated + optional JSON export / download), `search_boards`, `search_users`, `search_suggestions`, `get_home_feed`
- **Pins (6):** `get_pin`, `get_related_pins`, `save_pin`, `bulk_save_pins`, `create_pin`, `delete_pin`
- **Users, Boards & Media (8):** `get_my_profile`, `get_user_profile`, `get_my_boards`, `get_user_boards`, `get_board_pins`, `create_board`, `delete_board`, `bulk_download_pins`

## CLI

```bash
pinterest-mcp                     # Start MCP server (stdio)
pinterest-mcp login               # Open browser to sign in & save cookies
pinterest-mcp import-cookies      # Read cookies from stdin or --file <path>
pinterest-mcp status              # Check auth status
pinterest-mcp search "bauhaus"    # Quick search
pinterest-mcp logout              # Clear saved session
```

## License

[MIT](LICENSE)
