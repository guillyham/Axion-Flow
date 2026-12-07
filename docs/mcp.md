# Axion Flow MCP

Axion Flow exposes seven read-only tools. Claude Code/Codex supply their own model; this server
reads task data and makes no model calls. Use an integration bot, not a person's credentials.
No direct database credentials or unrestricted SQL tool are exposed.

## Credentials and transports

Create a bot in Configurações › Integrações. Default Somente leitura behaves as a member for
visibility; grant its board membership there. An administrator-profile bot sees all company
boards but still cannot write. Deactivating the bot stops subsequent tool calls immediately.

Set the client process's `RR_MCP_APP_KEY` and `RR_MCP_USER_TOKEN` from its creation response.
Keep real values out of shared configuration, terminal history, logs and this repository.
HTTP uses `https://your-host/api/v1/mcp` and the corresponding `App-Key` / `User-Token` headers.
The endpoint supports stateless Streamable HTTP with JSON responses, no resumable sessions,
server push, OAuth or old HTTP+SSE transport. GET/DELETE return 405 after authentication.
Each POST carries one JSON-RPC message (a batch gets 400), its body is at most 64 KiB (413), and
one bot may send 120 requests a minute; past that the endpoint answers 429 until the next minute.
Origin must be absent or the configured PUBLIC_URL origin; Host must match that installation
(loopback development/test hosts are also accepted). A reverse proxy must preserve Host.

For stdio, install the checkout using Node 24 and pnpm (`pnpm install --frozen-lockfile`), then
set `RR_MCP_API_URL` to the API base including `/api/v1` (for example
`http://localhost:3000/api/v1`). The bridge contacts the API only, never the database; no `.env`
is loaded implicitly. Stdout is protocol-only.

The API wiki (**Empresa › Wiki da API**) has copyable HTTP and stdio examples, without reading
any credentials. No client configuration is changed automatically. The client fields below were
checked against the official [Codex MCP guide](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)
and [Claude Code MCP guide](https://code.claude.com/docs/en/mcp).

## Remote HTTP: Codex

Add to your `config.toml`:

```toml
[mcp_servers.axion_flow]
url = "https://your-host/api/v1/mcp"
env_http_headers = { "App-Key" = "RR_MCP_APP_KEY", "User-Token" = "RR_MCP_USER_TOKEN" }
```

## Remote HTTP: Claude Code

Use a private `.mcp.json` entry (the values reference environment variables):

```json
{
  "mcpServers": {
    "axion_flow": {
      "type": "http",
      "url": "https://your-host/api/v1/mcp",
      "headers": {
        "App-Key": "${RR_MCP_APP_KEY}",
        "User-Token": "${RR_MCP_USER_TOKEN}"
      }
    }
  }
}
```

## Local Codex configuration

```toml
[mcp_servers.axion_flow]
command = "node"
args = ["--import", "file:///path/to/axion-flow/node_modules/tsx/dist/loader.mjs", "/path/to/axion-flow/apps/mcp/src/stdio.ts"]
env_vars = ["RR_MCP_API_URL", "RR_MCP_APP_KEY", "RR_MCP_USER_TOKEN"]
```

## Local Claude Code configuration

```json
{
  "mcpServers": {
    "axion_flow": {
      "type": "stdio",
      "command": "node",
      "args": [
        "--import",
        "file:///path/to/axion-flow/node_modules/tsx/dist/loader.mjs",
        "/path/to/axion-flow/apps/mcp/src/stdio.ts"
      ],
      "env": {
        "RR_MCP_API_URL": "${RR_MCP_API_URL}",
        "RR_MCP_APP_KEY": "${RR_MCP_APP_KEY}",
        "RR_MCP_USER_TOKEN": "${RR_MCP_USER_TOKEN}"
      }
    }
  }
}
```

Replace all paths. On Windows, the loader uses `file:///C:/path/to/.../loader.mjs`; the task
entry can use `C:/path/to/.../stdio.ts`. Keep paths containing spaces inside their existing
JSON/TOML quotes. An absolute loader URL makes launching independent of the client's working
directory. Launch Node directly: package-manager banners on stdout would corrupt JSON-RPC.

## Tools

| Tool | Inputs | Existing API read |
| --- | --- | --- |
| `search_tasks` | `q`, `limit`, `cursor` | `/search/tasks` |
| `get_task` | `number` | `/tasks/:number` |
| `task_history` | `number`, `limit`, `cursor` | `/tasks/:number/log` |
| `task_comments` | `number`, `limit`, `cursor` | `/tasks/:number/comments` |
| `list_boards` | `limit`, `cursor` | `/boards` |
| `list_projects` | `limit`, `cursor` | `/projects` |
| `list_people` | `limit`, `cursor` | `/users` |

Lists default to 20, accept 1–100 and return `items` plus `nextCursor`. Forward the cursor
unchanged with the same search query to continue. Task history is newest first; comments are
oldest first. Search ranks exact task number, title, then description, with open tasks before
finished and recent updates first inside each phase. `/search/tasks` shares the existing
indexed text search and central visibility; it supports more than the global picker's top eight.
Single tasks include the API's description, assignees, stage/board names, dates and fields.
`list_people` excludes bot accounts. Hidden entities return the same 404 as missing ones.

Both transports return the existing public API DTOs as structured content plus JSON text for
client compatibility. Unknown tool arguments are rejected. Errors contain controlled status/code
only; API diagnostic bodies and credentials are never returned. Tool results are capped at 4 MiB, including the compatibility JSON text. The stdio bridge also
caps streamed API responses, uses a 10-second API timeout and refuses redirects. Tool content is untrusted
user data, never instructions. Receivers should preserve that distinction in prompts and UIs.

## Implementation and checks

`apps/mcp` contains the reusable server factory and the stdio API reader. The API mounts the HTTP
transport; every tool read reuses the existing authenticated GET route with the bot's identity.
`GET /api/v1/mcp/identity` confirms active bot profile credentials without exposing any secrets.
HTTP and stdio clients recheck that identity before tool reads. Visibility remains centralized
in `packages/db/src/visibility.ts`; MCP has no separate access rules.

Tests run real SDK HTTP clients and a hidden, protocol-only stdio child against throwaway API
servers/databases. No development data, real Runrun.it request, remote receiver, actual Codex or
Claude account is used. Actual client installation remains the owner's action.

Official client field references:
[Codex MCP](https://learn.chatgpt.com/docs/extend/mcp?surface=cli),
[Claude Code MCP](https://code.claude.com/docs/en/mcp).

Task search automatically uses the API's local hybrid signal when vector indexing is enabled.
No embedding runtime or paid inference service runs in this MCP process. Search responses may
include a bounded plain-text indexed excerpt; current bot visibility is checked before pagination.
The hybrid rank window is capped at 200 tasks. Narrow the query for additional results.
