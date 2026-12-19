# MCP servers

AstraOne can connect to another server as a client. It can also serve selected tools to another agent. Configure these directions separately.

## Quick connections

- **Aside** uses the installed `aside mcp --host local` CLI. Choose **Add Aside**, review discovered tools and register only the ones you need. Browser tools may interact with signed-in sites.
- **Rex** enables a native read-only session list through the CLI bundled in /Applications/Rex.app. Ask “List my Rex sessions.” Only labels and IDs are returned. “Switch to Rex” also works as a local app command.
- **Codex** can act as your model via the signed-in CLI. To let Codex call AstraOne, open **MCP setup**, enable the server, set `ASTRAONE_TOKEN` in the environment that starts Codex, then copy and run the setup command. The command never contains the token.
- **Agent to agent** supports outbound [A2A 1.0](https://a2a-protocol.org/latest/specification/) text tasks. Save a trusted JSON-RPC endpoint and optional bearer token. Ask your tool-capable model to delegate a specific task. AstraOne calls `SendMessage` and returns the immediate response or task status. It does not poll, stream or cancel remote work. Saving the address does not verify the remote agent.

## Connect a tool to AstraOne

1. In **Settings → Connections**, add a remote endpoint or local stdio process. Give it a unique identifier.
2. For a remote service, use its documented HTTPS endpoint and a scoped bearer token. For a local process, review the executable and arguments. Use one argument per line. A local server runs with your user account’s access.
3. Connect and inspect the advertised tools. Register the ones you intend to use. Start with a read-only operation on test data.
4. Review tool policies in **Permissions**. Disconnect or remove the server when finished. Avoid embedding credentials in URLs, headers, arguments or environment fields stored in preferences.

## Let another agent call AstraOne

Open **Settings → MCP server**. Keep the server disabled until needed. The default address is `http://127.0.0.1:4317/`. Use the URL and bearer token from the running app. It speaks Streamable HTTP. Keep the endpoint on loopback and the token out of tracked configuration.

| Tool | Initial availability when server is on |
| --- | --- |
| `astra_get_last_answer` | Enabled. Returns the latest reply, which may be private. |
| `astra_show_overlay_message` | Enabled. Shows a status message. |
| `astra_request_user_approval` | Enabled. Presents a request for a human decision. |
| `astra_panic_clear_buffer` | Enabled. Stops the session. |
| `astra_ask_about_screen` | Opt-in. Requires an existing stream and separate approval. |
| `astra_desktop` and `astra_annotate` | Opt-in. Require separate approval for each external request. |

Review the toggles before sharing the token. The app supplies configuration snippets for clients. Rotate a disclosed token immediately and update each client. Full Bypass never authorizes an inbound request.

[Desktop modes](https://github.com/mrdulasolutions/AstraOne/wiki/Agent-Mode) · [Local storage](https://github.com/mrdulasolutions/AstraOne/blob/main/PRIVACY.md)
