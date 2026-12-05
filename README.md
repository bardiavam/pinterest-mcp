# pinterest-mcp

Give your AI agent direct access to Pinterest without interrupting you to log in.

`pinterest-mcp` is a fast, standalone Model Context Protocol (MCP) server and CLI for Pinterest. It handles public discovery in guest mode, recovers expired sessions silently from your saved browser profile, downloads 100+ visual references into numbered contact sheets in a single call, and manages boards and pins end to end.

---

## Why Use This

- **Zero-friction agent auth.** Public search, pin metadata, related pins, board inspection, and bulk downloads work immediately without an account. When an account tool is needed, `auth_ensure` silently restores or refreshes your session before ever opening a browser window.
- **Built for visual design workflows.** `curate_design_references` searches across multiple cross-disciplinary queries in parallel, removes duplicates, downloads images concurrently, and renders numbered contact sheets (`HTML` and `PNG`) so multimodal agents can triage 100+ references cleanly.
- **Teaches agents how to use references.** Ships with built-in MCP server instructions, a `design_reference_workflow` prompt, and a drop-in agent skill (`skills/pinterest-design-synthesis/SKILL.md`) modeled on real studio curation: cross-disciplinary sourcing, 3-pass culling, and property-to-token synthesis instead of copying UI templates.

---

## Quick Start

Requires Node.js `>= 20`.

```bash
git clone https://github.com/bardiavam/pinterest-mcp.git
cd pinterest-mcp
npm install
npm run build
```

Optional one-time account sign-in (only needed for private boards, Home Feed, or saving/creating pins):

```bash
node dist/cli.js login
```

### Connect to Your MCP Client

Add this to your MCP configuration (`~/.gemini/config/mcp_config.json` for Antigravity, or your Claude Desktop / Cursor / Codex config):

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

Or run directly from GitHub with `npx`:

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

---

## How Agent-First Auth Works

Most Pinterest scrapers either break as soon as cookies rotate or force the user to log in manually on every task. `pinterest-mcp` follows a strict escalation order so the user is only interrupted as a last resort:

1. **Guest mode for discovery.** Read-only tools (`search_pins`, `bulk_search_pins`, `curate_design_references`, `search_boards`, `search_users`, `search_suggestions`, `get_pin`, `get_related_pins`, `get_user_profile`, `get_user_boards`, `get_board_pins`, `bulk_download_pins`) work out of the box and refresh anonymous CSRF tokens automatically on `401`/`403`.
2. **Silent recovery cascade (`auth_ensure`).** Before an account-only call fails or opens a window, the client silently checks five sources in order:
   1. Verified in-memory session
   2. Hot-reload of `~/.pinterest-mcp/session.json` from disk
   3. `PINTEREST_COOKIES`, `PINTEREST_COOKIES_FILE`, or local `~/PinterestPersonal/*pinterest*.json` exports
   4. Headless cookie renewal from the persistent `~/.pinterest-mcp/browser-profile` (`--headless=new`)
   5. Headless email/password login if `PINTEREST_EMAIL` and `PINTEREST_PASSWORD` are set (stops immediately if a CAPTCHA or 2FA challenge appears)
3. **Interactive fallback only when required.** Only when every silent path fails (or `force: true` is explicitly passed) does `auth_login` open your installed Chrome, Edge, Brave, or Helium window at `pinterest.com/login` with zero automation flags, keeping Google and Apple sign-in working normally.

### Optional Environment Variables

| Variable | Purpose |
| :--- | :--- |
| `PINTEREST_MCP_HOME` | Custom directory for `session.json` and `browser-profile` (default: `~/.pinterest-mcp`) |
| `PINTEREST_BROWSER` | Explicit path to Chrome, Edge, Brave, or Helium executable |
| `PINTEREST_COOKIES` | Raw `Cookie` header string or JSON cookie array |
| `PINTEREST_COOKIES_FILE` | Path to a file containing raw or JSON Pinterest cookies |
| `PINTEREST_EMAIL` / `PINTEREST_PASSWORD` | Optional credentials for silent headless sign-in into the dedicated profile |

---

## MCP Tools (26) & Prompt (1)

### Authentication (5)

| Tool | Description |
| :--- | :--- |
| `auth_ensure` | Run silent session recovery without opening a window; returns `actionNeeded` and `agentGuidance`. Call before `auth_login`. |
| `auth_status` | Return current mode (`authenticated` or `guest`), recovery readiness, and background login state. |
| `auth_login` | Run silent recovery first; open a local browser window only if recovery fails or `force: true`. |
| `auth_import_cookies` | Import Pinterest cookies from a raw header string or JSON array. |
| `auth_logout` | Clear saved session cookies from disk and memory. |

### Search, Discovery & Design Curation (7)

| Tool | Description |
| :--- | :--- |
| `curate_design_references` | Search across multiple cross-disciplinary queries, download images concurrently, write `pins.json`, and generate numbered `HTML` + `PNG` contact sheets. |
| `bulk_search_pins` | Run concurrent deduplicated searches across up to 50 queries with filters, optional JSON export, and media download. |
| `search_pins` | Search pins with pagination, dimension/orientation filters, and promoted-pin exclusion. |
| `search_boards` | Search public Pinterest boards. |
| `search_users` | Search Pinterest creators and accounts. |
| `search_suggestions` | Fetch Pinterest typeahead keyword suggestions. |
| `get_home_feed` | Fetch your signed-in Home Feed (auto-recovers saved session silently). |

### Pins, Boards, Users & Media (14)

- **Pins:** `get_pin`, `get_related_pins`, `save_pin`, `bulk_save_pins`, `create_pin`, `delete_pin`
- **Users & Boards:** `get_my_profile`, `get_user_profile`, `get_my_boards`, `get_user_boards`, `get_board_pins`, `create_board`, `delete_board`
- **Media:** `bulk_download_pins` (concurrent downloads from a board or pin list)

### MCP Prompt (1)

- `design_reference_workflow` guides an agent through defining a verbal constraint, pulling 100+ cross-disciplinary references via `curate_design_references`, culling via contact sheets to 5 job-assigned anchors, and translating visual properties into design tokens.

---

## Bundled Agent Skill

Copy `skills/pinterest-design-synthesis` into your project's `.agents/skills/` or global `~/.gemini/config/skills/` directory to give any agent the complete reference-curation runbook:

- `skills/pinterest-design-synthesis/SKILL.md`: 5-phase reference synthesis workflow
- `skills/pinterest-design-synthesis/references/curation-framework.md`: cross-disciplinary query patterns and translation examples
- `skills/pinterest-design-synthesis/scripts/fetch_and_sheet.mjs`: standalone CLI fallback for 100+ reference contact sheets

---

## CLI Reference

```bash
pinterest-mcp                     # Start MCP server over stdio
pinterest-mcp ensure              # Silently recover/verify session (never opens a window)
pinterest-mcp ensure --require-account
pinterest-mcp login [--force]     # Silent recovery first; opens browser only if needed
pinterest-mcp import-cookies      # Import cookies from stdin or --file <path>
pinterest-mcp status              # Print auth status and agent guidance
pinterest-mcp search "bauhaus"    # Quick pin search test
pinterest-mcp logout              # Clear saved session
```

---

## License

Licensed under the [MIT License](LICENSE) with strict notice and attribution preservation.

Any copy, fork, redistribution, or substantial portion of this software (in source, compiled, or bundled MCP/skill form) **must** retain the original copyright notice (`Copyright (c) 2026 bardiavam`) and the full text of [LICENSE](LICENSE). See [LICENSE](LICENSE) for full terms and trademark/non-endorsement notices.
