# Agimut MCP bridge

Sends Agimut feedback straight to your coding agent. When you press **Send to agent** in the extension, the feedback markdown goes to the connected MCP client (Claude Code, Cursor, Codex, and others) instead of only to the clipboard.

```
Agimut extension ──POST 127.0.0.1:4719──▶ agimut-mcp (server.js) ◀──MCP stdio──▶ your agent
   (background.js)                            in-memory queue
```

Your agent starts `server.js` as a stdio MCP server. Each running server also listens on `127.0.0.1`, starting at port 4719 and trying up to 4728 if a port is taken. The extension probes those ports to find it.

## Install

Requires Node 18 or newer.

```sh
cd /path/to/agimut/mcp
npm install
```

In the snippets below, replace `/path/to/agimut` with the absolute path to the folder that contains `manifest.json`.

### Claude Code

```sh
claude mcp add agimut -- node /path/to/agimut/mcp/server.js
# all projects:
claude mcp add --scope user agimut -- node /path/to/agimut/mcp/server.js
```

### Cursor

`~/.cursor/mcp.json` (global) or `.cursor/mcp.json` (project):

```json
{
  "mcpServers": {
    "agimut": {
      "command": "node",
      "args": ["/path/to/agimut/mcp/server.js"]
    }
  }
}
```

### Codex

`~/.codex/config.toml`:

```toml
[mcp_servers.agimut]
command = "node"
args = ["/path/to/agimut/mcp/server.js"]
```

Or run `codex mcp add agimut -- node /path/to/agimut/mcp/server.js`.

### Other clients

Any MCP client that supports stdio servers works. The command is `node /path/to/agimut/mcp/server.js`.

## Use

1. Start your agent. The popup's **Agent bridge** row should show "Connected to <agent>".
2. Annotate a page in Agimut and press **Send to agent**.
3. Ask your agent to "apply the Agimut feedback". It calls `agimut_get_feedback`. You can also say "wait for my Agimut feedback" and it will call `agimut_wait_for_feedback` and act as soon as you press Send.

| Tool | What it does |
| --- | --- |
| `agimut_get_feedback` | Returns the newest unread item and marks it read. Takes an optional `id` to fetch a specific item. |
| `agimut_list_feedback` | Lists received items: id, read state, time, count, title and URL. |
| `agimut_wait_for_feedback` | Long-polls until the next Send. The default `timeout_seconds` is 300 and the maximum is 3600. |
| `agimut_clear_feedback` | Removes all items, only read ones (`read_only`), or a single `id`. |

Resources: `agimut://feedback/latest` (subscribable) and `agimut://feedback/{id}`. When new feedback arrives, the server sends `notifications/resources/updated`, `resources/list_changed` and a `notice` log message. Clients that support these notifications see the new feedback without polling.

## Configuration (env vars)

| Var | Default | Purpose |
| --- | --- | --- |
| `AGIMUT_PORT` | `4719` | First port to try. The server tries 10 ports in total. The extension only probes 4719–4728. |
| `AGIMUT_TOKEN` | none | Shared secret. When set, requests must include `X-Agimut-Token`. To give the extension the same value, run `chrome.storage.local.set({agimutBridgeToken:'…'})` from the extension's service-worker console. |
| `AGIMUT_EXTENSION_ID` | none | Accepts only this `chrome-extension://<id>` Origin. |
| `AGIMUT_PERSIST` | off | Set to `1` to also keep the last 10 items in `$TMPDIR/agimut-mcp/recent.json` (file mode 0600). |
| `AGIMUT_DEV` | off | Set to `1` to accept requests that have no Origin header, for curl testing. |

Example with Claude Code: `claude mcp add agimut -e AGIMUT_TOKEN=abc -- node /path/to/agimut/mcp/server.js`.

## Security

- The server binds `127.0.0.1` only. The `Host` header must be `127.0.0.1:<port>` or `localhost:<port>`, which blocks DNS rebinding.
- The `Origin` header must be `chrome-extension://…` or `moz-extension://…`. Web pages are rejected, and so are requests without an Origin unless `AGIMUT_DEV=1`.
- Requests must be POST with `Content-Type: application/json`. Bodies are capped at 1 MB. The server sends no CORS headers.
- Feedback stays in memory, capped at 50 items. Nothing is written to disk unless `AGIMUT_PERSIST=1`.

## HTTP API (used by `background.js`)

- `POST /agimut/status` returns `{ok, app:"agimut-mcp", version, port, connected, agent?, attachedAt?, unread, tokenRequired}`.
- `POST /agimut/feedback` takes `{markdown, url, title, count, createdAt}` and returns `{ok, delivered, id, agent?}`. Feedback is queued even if no agent is attached (`delivered:false`).

To test by hand:

```sh
AGIMUT_DEV=1 node server.js        # stdin open = waiting for an MCP client
curl -s -X POST -H 'Content-Type: application/json' -H 'Origin: chrome-extension://test' \
  -d '{"markdown":"## Fix the header","url":"http://localhost:3000/","title":"Home","count":1,"createdAt":0}' \
  http://127.0.0.1:4719/agimut/feedback
```

## Tests

```sh
npm test
```

The tests start the server and connect a real MCP client from the SDK over stdio. They list and call every tool, POST feedback with an extension Origin, check the long-poll, resources and notifications, check connected=false/true, and check the Origin, Host, token, content-type and body-size checks. They also run `../background.js` in a VM with a mocked `chrome` API.

## Troubleshooting

- **Popup says "Not connected"**: the agent has not started the server. Check `claude mcp list` or the MCP panel in Cursor/Codex, and make sure `npm install` ran in `mcp/`. Run `node /path/to/agimut/mcp/server.js` by hand: it should print `listening on http://127.0.0.1:4719` to stderr and then wait.
- **"Server running, no agent attached"**: a server is up but its MCP client has not finished initializing. Restart the agent session.
- **Several agents open**: each one runs its own server on the next free port. The extension sends to the agent that connected most recently.
- **`unauthorized`**: `AGIMUT_TOKEN` is set but the extension's `agimutBridgeToken` is missing or different.
- **`forbidden`**: the Origin was rejected. Check `AGIMUT_EXTENSION_ID`, or use `AGIMUT_DEV=1` when testing with curl.
- **The wait tool times out early**: some clients cap tool calls at about 60 s. The agent can simply call it again.
- **Port range exhausted**: free a port in 4719–4728. The MCP tools keep working, but the extension cannot reach the server.
- **After editing `background.js` or `manifest.json`**: reload the extension at `chrome://extensions`.
