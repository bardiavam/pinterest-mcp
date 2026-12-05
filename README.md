# 📌 pinterest-mcp

Minimal, fast **Pinterest MCP server & CLI client** — log in with your own account via a real browser window, bulk search with deduplication & filters, manage boards/pins, and download media.

## Quick Start

```bash
git clone https://github.com/bardiavam/pinterest-mcp.git
cd pinterest-mcp && npm install && npm run build
node dist/cli.js login
```

### Login (one command, once)

`pinterest-mcp login` (or the `auth_login` tool from your AI client):

1. If your saved session still works, it just says so. Nothing opens.
2. Otherwise it opens **your own** Chrome / Edge / Brave / Helium at pinterest.com/login as a completely normal window: no automation and no remote debugging, so Google sign-in works. Sign in however you like.
3. **Close the window when you're signed in.** The tool then quietly reopens that profile in the background, saves your Pinterest cookies to `~/.pinterest-mcp/session.json`, and you're done.

The browser keeps its own profile (`~/.pinterest-mcp/browser-profile`), so logging in again later is instant. Use `login --force` to switch accounts.
From an AI client, `auth_login` returns right away so the tool call never times out. Then call `auth_status` to confirm.

No browser available? Paste cookies instead: `pinterest-mcp import-cookies --file cookies.json` or set `PINTEREST_COOKIES`. Search and browsing also work logged out (guest mode).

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

- **Auth (4):** `auth_status`, `auth_login` (one-time sign-in in your own browser, non-blocking), `auth_import_cookies`, `auth_logout`
- **Search & Feed (6):** `search_pins`, `bulk_search_pins` (concurrent + deduplicated + optional JSON export / download), `search_boards`, `search_users`, `search_suggestions`, `get_home_feed`
- **Pins (6):** `get_pin`, `get_related_pins`, `save_pin`, `bulk_save_pins`, `create_pin`, `delete_pin`
- **Users, Boards & Media (8):** `get_my_profile`, `get_user_profile`, `get_my_boards`, `get_user_boards`, `get_board_pins`, `create_board`, `delete_board`, `bulk_download_pins`

## CLI

```bash
pinterest-mcp                     # Start MCP server (stdio)
pinterest-mcp login               # Sign in once (instant next time; --force to switch account)
pinterest-mcp import-cookies      # Read cookies from stdin or --file <path>
pinterest-mcp status              # Check auth status
pinterest-mcp search "bauhaus"    # Quick search
pinterest-mcp logout              # Clear saved session
```

## License

[MIT](LICENSE)
