# What AstraOne can see, send and store

Opening the menu, sharing a screen, sending a request and joining a Live session are separate actions. Check the menu bar for sharing, microphone and bypass status. **⌘ Esc** ends the current session. Closing the popover leaves it running.

## Where data goes

| Feature | On this Mac | May leave the Mac |
| --- | --- | --- |
| Local app commands | Supported app launches and blank-tab commands use macOS APIs. Browser verification checks window and tab state. | No model call for a recognized standalone command outside Live. The requested app may use its own network connection. |
| Standard chat | AstraOne assembles the prompt, up to eight recent messages and tool results. | The selected provider or CLI receives that context, plus a fresh frame on each model turn while sharing. |
| Backup provider | Off by default and configured separately per hosted API. | A retry can send the same prompt, recent context, tool definitions and shared frame to the chosen backup. That provider handles subsequent tool results for this request. |
| Screen sharing | The display stream stays active until stopped. Idle frames are dropped. All displays combines the selected layout, including notifications. | A vision request can include everything visible in that frame. A tool that reads the interface can also return labels and positions. |
| Hey Astra and Parakeet | Speech recognition runs locally after a separate model download. Follow-ups last 20 seconds by default. Stay awake removes the timeout after waking. Nearby speech can trigger commands until you say “Astra, go to sleep” or stop listening. | Recognized requests follow the selected chat route. Model downloads contact the file hosts listed in [NOTICE.md](NOTICE.md). |
| Gemini Live | A separate conversation runs until ended. | Google receives microphone audio and, in **Voice + display**, a continuous sequence of display frames. |
| macOS voices | Installed voices read answer text on the Mac. | No AstraOne cloud speech request. |
| ElevenLabs | Dictation and spoken replies are optional. | Cloud dictation sends recorded audio. Speech synthesis sends answer text, including replies from a local model if enabled. |
| Connections | Rex returns session names and IDs to the selected model. Aside MCP tools can interact with your browser. | A2A sends delegated text to the configured agent, which may act on it. The model creates this text from context. The agent’s answer goes back to the model. Stop cannot undo remote work. |
| MCP | Local tools run with the access of their process. The inbound server is off by default. | Connected services can receive tool arguments. Enabled external agents can read the most recent answer and request additional capabilities. |

A local model does not make a connected tool or signed-in CLI local. For local processing, choose a local server and Parakeet, leave cloud voice off, and review every connected tool. Earlier local commands can appear in later conversational context.

## Local state

AstraOne normally stores preferences and its audit log under `~/Library/Application Support/AstraOne/`. An upgraded installation may use the old `Astra Dock` profile. Local recognition models live under `AstraOne/models/`.

- `prefs.json` contains settings and connector configuration. Provider keys and bearer tokens use Electron `safeStorage` where available. The fallback is **base64 encoding without encryption**. Local server environment values and custom headers can be stored as plain text. Keep the entire profile private.
- `audit.log` records tool identifiers, argument hashes, timing, approval and result metadata. Error strings may contain sensitive service details. Stop clears session context but leaves preferences and logs intact.
- Codex image input uses temporary files removed after the call. External clients, providers and tools have their own storage and retention behavior.

## Control access

Use **Settings → Privacy** to choose a display and review setup. Turn off automatic sharing and listening if you prefer to start them manually. Use **Settings → Connections** to disconnect tools and **MCP server** to stop inbound access or rotate its token. Use macOS **Privacy & Security** to revoke system grants.

[Report a security concern](SECURITY.md) · [Review control modes](docs/wiki/Agent-Mode.md)
