# Excalidraw Cloud MCP

An MCP server that lets AI agents read and draw on boards in a self-hosted
Excalidraw deployment (the one in this repo). It talks to the deployment's
`/api/agent/*` endpoints using a personal access token, so every board role and
permission is enforced server-side.

- **Transport:** stdio (launched by the MCP client)
- **Writes:** elements are encrypted server-side with each board's room key, so
  agents never need the encryption key and the scene stays end-to-end encrypted
  at rest, exactly like the browser client.

## 1. Create an access token

Tokens authenticate as the user that creates them; a token for the board owner
can access everything that owner can.

Log in and create one against your deployment:

```bash
# sign in (stores the session cookie)
curl -s -c cookies.txt -X POST https://excalidraw.agamya.dev/api/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"you@example.com","password":"…"}'

# mint a token — the `token` field is shown only once
curl -s -b cookies.txt -X POST https://excalidraw.agamya.dev/api/auth/tokens \
  -H 'content-type: application/json' -d '{"name":"mcp"}'
```

Save the returned `token` (starts with `exc_`). List or revoke later with
`GET /api/auth/tokens` and `DELETE /api/auth/tokens/:id`.

## 2. Run the server

```bash
# from the repo root (Yarn 4 workspaces — installs all workspaces incl. mcp)
yarn install
yarn workspace excalidraw-cloud-mcp build

EXCALIDRAW_API_URL=https://excalidraw.agamya.dev \
EXCALIDRAW_API_TOKEN=exc_… \
node mcp/dist/index.js
```

Environment variables:

| Variable | Default | Description |
| --- | --- | --- |
| `EXCALIDRAW_API_URL` | `https://excalidraw.agamya.dev` | Base URL of the deployment |
| `EXCALIDRAW_API_TOKEN` | — (required) | Personal access token |

## 3. Configure an MCP client

**Claude Code**

```bash
claude mcp add excalidraw --scope user \
  -e EXCALIDRAW_API_TOKEN=exc_… \
  -e EXCALIDRAW_API_URL=https://excalidraw.agamya.dev \
  -- node /absolute/path/to/mcp/dist/index.js
```

**Claude Desktop / Cursor** (`claude_desktop_config.json` / `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "excalidraw": {
      "command": "node",
      "args": ["/absolute/path/to/mcp/dist/index.js"],
      "env": {
        "EXCALIDRAW_API_URL": "https://excalidraw.agamya.dev",
        "EXCALIDRAW_API_TOKEN": "exc_…"
      }
    }
  }
}
```

## Tools

| Tool | Description |
| --- | --- |
| `list_boards` | List boards the token can access |
| `create_board` | Create an empty board |
| `read_board` | Read a board's elements (compact summary by default) |
| `set_scene` | Replace or merge raw Excalidraw elements |
| `delete_elements` | Remove elements by id |
| `draw_diagram` | Draw labeled boxes + bound arrows; creates a board or merges into one |

Example prompt: *"Draw an architecture diagram: Browser → API Server → Postgres,
then add a cache between the API and the database on board &lt;id&gt;."*

## How writes work

`draw_diagram` builds native Excalidraw elements (rectangles with bound text,
arrows bound to their endpoints) and sends them to `PUT /api/agent/boards/:id/scene`
with `mode: merge`. The server decrypts the current scene with the board's
`room_key`, merges by element id, re-encrypts, and bumps `scene_version` with
optimistic concurrency (`baseVersion` → `409` on conflict). Open browser tabs
pick up the change on their next load.
