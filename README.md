# 📌 pinterest-mcp

> A full-featured **Pinterest MCP server & CLI client** that acts like a real Pinterest client with your own account — log in via interactive browser or cookies, run multi-query **bulk searches** with deduplication and filtering, manage boards/pins/sections, download high-res media, export moodboards, and analyze visual trends.

[![Node >= 20](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![MCP Compatible](https://img.shields.io/badge/MCP-43%20Tools%20%7C%203%20Resources%20%7C%203%20Prompts-E60023)](https://modelcontextprotocol.io)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

---

## ✨ Highlights

- **42 MCP Tools + 3 Resources + 3 Prompts** covering the full Pinterest workflow.
- **Log in with your own account** (multi-profile support!):
  - **Interactive Browser Login** (`auth_login_browser` / `pinterest-mcp login`) — opens a real Chrome/Edge/Chromium window to `pinterest.com/login` (supports email/password, Google/Apple SSO, and 2FA; never stores passwords).
  - **Instant Cookie Import** (`auth_import_cookies`) — accepts raw `Cookie:` headers, JSON cookie arrays (Cookie-Editor / EditThisCookie / Playwright `storageState`), or Netscape `cookies.txt`.
  - **Zero-Config Guest Mode** — public search, bulk search, typeahead, boards, user profiles, trend analysis, and downloads work immediately out of the box.
- **Flagship Bulk Search (`bulk_search_pins`)** — run up to 50 queries concurrently with built-in pacing, exponential backoff, cross-query deduplication, resolution/orientation/video/domain/promoted filtering, and optional one-shot export (`.json`, `.csv`, `.md`) or image download.
- **Full Account Actions** — browse your Home Feed, list secret & public boards, create/edit/delete boards & sections, create pins (remote URL or local file upload), save/repin & `bulk_save_pins`, `bulk_move_pins`, react, comment, and follow creators.
- **Dual MCP Transport** — runs over **stdio** (default) or **Streamable HTTP** (`--http --port 3333`) plus a standalone **CLI**.

---

## 🚀 Quick Start

### Zero-Clone One-Liner (via `npx`)

```bash
# Sign in interactively (opens Chrome / Helium / Brave / Edge):
npx -y github:bardiavam/pinterest-mcp login

# Or run directly as an MCP server:
npx -y github:bardiavam/pinterest-mcp
```

### Or Clone & Build Locally

```bash
git clone https://github.com/bardiavam/pinterest-mcp.git
cd pinterest-mcp
npm install
npm run build
```

### 2. Sign In With Your Pinterest Account (Optional for Public Search, Required for Account Actions)

**Option A — Interactive Browser Login (recommended):**
```bash
node dist/cli.js login
# Or save into a named profile:
node dist/cli.js login --profile work
```
A real Chrome/Edge window opens to `https://www.pinterest.com/login/`. Sign in normally; session cookies are captured and saved locally under `~/.pinterest-mcp/profiles/<profile>.json` (`0600` permissions).

**Option B — Import Cookies Directly:**
```bash
node dist/cli.js import-cookies --file cookies.json
```
Or call the `auth_import_cookies` / `auth_login_browser` MCP tool directly from your AI assistant!

**Option C — Environment Variable (CI / Headless):**
```bash
export PINTEREST_COOKIES="csrftoken=...; _auth=1; _pinterest_sess=..."
```

---

## 🔌 Connect to MCP Clients

### Antigravity / Claude Desktop / Cursor / Windsurf

Add to your MCP configuration (`mcp_config.json`, `claude_desktop_config.json`, or `.cursor/mcp.json`):

**Zero-clone (`npx` from GitHub):**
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

**Or using a local clone (faster startup):**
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

### Streamable HTTP Mode (Remote / Web Clients)

```bash
node dist/cli.js --http --port 3333
# MCP endpoint: http://127.0.0.1:3333/mcp
# Health check: http://127.0.0.1:3333/health
```

---

## 🛠️ Complete Tool Catalog (43 Tools)

### Auth & Multi-Profile Session (8)
| Tool | Description |
| :--- | :--- |
| `auth_status` | Show current auth mode (`authenticated` / `guest`), active profile, username, and cookie status |
| `auth_login_browser` | Open Helium/Chrome/Brave/Edge/Chromium to sign in manually and save your Pinterest session |
| `auth_login_portal` | Start a secure `127.0.0.1` web login portal and return a clickable URL (works even in headless/sandboxed agent shells without pasting cookies into chat) |
| `auth_import_cookies` | Import cookies from a raw `Cookie` header, JSON array/storageState, or Netscape `cookies.txt` |
| `auth_configure_api_v5` | Optionally store an official Pinterest REST API v5 OAuth bearer token |
| `auth_list_profiles` | List all saved account profiles |
| `auth_switch_profile` | Switch active account profile (`default`, `work`, `personal`, etc.) |
| `auth_logout` | Clear saved session cookies for a profile |

### Search, Bulk Search & Discovery (8)
| Tool | Description |
| :--- | :--- |
| `search_pins` | Global pin search with auto-pagination, bookmarks, and resolution/orientation/video/domain/promoted filters |
| `bulk_search_pins` | **Power tool:** run up to 50 queries concurrently with deduplication, filters, and direct JSON/CSV/Markdown export or image download |
| `search_boards` | Search public Pinterest boards |
| `search_users` | Search Pinterest creators and users |
| `search_suggestions` | Live Pinterest autocomplete keyword expansion (great for feeding `bulk_search_pins`) |
| `get_home_feed` | Fetch your personalized Pinterest Home Feed *(auth required)* |
| `get_related_pins` | Find visually & topically similar pins for a pin |
| `analyze_search_trends` | Compute dominant colors, top domains, orientations, video ratio, average dimensions, top creators, and frequent keywords |

### Pins & Actions (9)
| Tool | Description |
| :--- | :--- |
| `get_pin` | Full pin metadata (all image sizes, video streams, dominant color, link, pinner, stats) |
| `save_pin` | Save (repin) a pin to one of your boards/sections *(auth required)* |
| `bulk_save_pins` | Save up to 100 pins in bulk to a board/section with per-pin error isolation *(auth required)* |
| `create_pin` | Create a new pin from a remote `image_url` or local `image_path` upload *(auth required)* |
| `edit_pin` | Update title, description, link, alt text, board, or section *(auth required)* |
| `delete_pin` | Delete a pin you own *(auth required)* |
| `react_pin` | Add or remove a reaction (love/heart) on a pin *(auth required)* |
| `get_pin_comments` | List comments on a pin |
| `add_pin_comment` | Post a comment on a pin *(auth required)* |

### Boards & Sections (11)
| Tool | Description |
| :--- | :--- |
| `get_my_boards` | List all your boards including secret boards *(auth required)* |
| `get_user_boards` | List public boards for any username |
| `get_board` | Fetch board metadata by ID, `username/board-slug`, or URL |
| `get_board_pins` | Fetch up to 500 pins from any board with auto-pagination |
| `create_board` | Create a new public or secret board *(auth required)* |
| `edit_board` | Update board name, description, or privacy *(auth required)* |
| `delete_board` | Delete a board *(auth required)* |
| `get_board_sections` | List sections in a board |
| `create_board_section` | Create a new section in a board *(auth required)* |
| `get_section_pins` | Fetch pins inside a board section |
| `bulk_move_pins` | Move up to 100 pins into a target board or section *(auth required)* |

### Users, Media & Export (7)
| Tool | Description |
| :--- | :--- |
| `get_my_profile` | Get your logged-in Pinterest profile & stats *(auth required)* |
| `get_user_profile` | Get any creator's profile, bio, website, and counts |
| `get_user_pins` | List pins created/saved by a user |
| `follow_user` | Follow or unfollow a creator *(auth required)* |
| `download_pin_media` | Download highest-res image or direct video for a single pin |
| `bulk_download_pins` | Concurrently download an entire board or pin batch with a `manifest.json` index |
| `export_board` | Export any board to `.json`, `.csv`, or a visual `.md` Markdown moodboard |

### MCP Resources & Prompts
- **Resources:** `pinterest://status`, `pinterest://me`, `pinterest://me/boards`
- **Prompts:** `moodboard-research`, `bulk-visual-sourcing`, `organize-board`

---

## 💻 CLI Usage

```bash
pinterest-mcp                           # Start MCP server on stdio
pinterest-mcp --http --port 3333        # Start MCP Streamable HTTP server
pinterest-mcp login [--profile work]    # Interactive browser login
pinterest-mcp import-cookies --file c.json
pinterest-mcp status                    # Inspect active auth status
pinterest-mcp profiles                  # List saved profiles
pinterest-mcp search "bauhaus poster" --limit 15
pinterest-mcp logout
```

---

## 🧪 Development & Testing

```bash
npm run typecheck   # Strict TypeScript checks
npm run build       # Compile to dist/
npm test            # Unit + in-memory MCP protocol tests (Vitest)
npm run test:live   # Live smoke test against Pinterest public endpoints
```

---

## ⚠️ Disclaimer

This project interacts with Pinterest's web client resource endpoints using your own authenticated browser session (or guest session for public queries) and optional official API v5 token. Use responsibly, respect Pinterest's Terms of Service and rate limits, and never commit your `~/.pinterest-mcp/` session files or cookies to git.

## 📄 License

[MIT](LICENSE)
