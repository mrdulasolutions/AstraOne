# What AstraOne can see, send and store

Opening the menu, sharing a screen, sending a request and joining a Live session are separate actions. Check the menu bar for sharing, microphone and bypass status. **⌘ Esc** ends the current session. Closing the popover leaves it running.

## App discovery and control recognition in 2.1

- Astra keeps app names and bundle identifiers in memory. It watches standard Applications folders for changes, refreshes the list daily and includes running desktop apps. It reads bundle metadata without opening apps or indexing your documents.
- With continuity enabled, Full Bypass and direct screen sharing active, Astra can check the front window on each shared display for enabled controls. It compares short-lived, session-salted hashes of control labels locally. It discards the hints when sharing stops or changes. These observations do not read field contents or send the index to a model.
- For a local click command with no matching accessible name, Astra can use Apple Vision and button edges in the existing shared stream. An enabled Accessibility button and a fresh hit test must agree before input. Private app sharing excludes this fallback. This local check does not change what an active Live session can receive.

## What changes in 2.0

- **Private app sharing** filters one selected display on this Mac. It can show windows behind other windows. One-app mode includes windows of that app, including other documents. Exclusions include only eligible apps present when the session starts. Restart sharing after changing apps or displays. The selected provider can still receive filtered frames. Desktop control, OCR and tools are disabled in this mode.
- **Browser pairing** uses an expiring code and a local loopback connection. The optional [extension](extensions/astra-browser/README.md) reads visible controls in the paired page. It receives requested labels and typed values. A website can save an edit without a Submit button. Pair only sites you trust. Screen sharing remains independent.
- **Shortcuts, workflows and personal vocabulary** are stored in local preferences. Avoid secrets in names, corrections and commands. Workflows ask for a fresh field value each time. Spoken or typed values can still enter the target app, chat history or a Live session.
- **Agent workspace** sends the task and current brief to both agents. An optional MCP read requires a separate confirmation before Astra calls the server and shares up to 1,600 characters of its text. The lead receives both responses for synthesis. No screen, chat history or desktop tools are attached. An A2A peer can process or keep its task independently. Stopping locally may leave a remote task running. Use Connections to check it.
- A saved project brief uses Electron safeStorage on this Mac. Forget the brief to remove the stored copy. Clear the job separately to discard the visible output. Neither action deletes copies already sent to providers.
- The system check runs locally. The microphone test measures level and the button test targets an AstraOne control. Desktop audit entries use fixed failure categories. The offline benchmark uses generated inputs. Provider benchmarks are separate.

## Where data goes

| Feature | On this Mac | May leave the Mac |
| --- | --- | --- |
| Local app commands | AstraOne reads installed app names and identifiers, uses Spotlight to find paths and inspects accessible labels and fields for desktop actions. Finder and browsers can confirm actions through Automation. | No model call for a recognized standalone command outside Live. The requested app may use its own network connection. |
| Settings → Benchmark | Local controls and the isolated Chromium practice window run offline. The simulated browser has no access to real apps, screen frames, microphones, chat history or external tools. | Selecting an API model sends generated tasks, tool definitions and simulated controls and results to that provider. A run can make up to eight billable requests. |
| Standard chat | AstraOne assembles the prompt, up to eight recent messages and tool results. | The selected provider or CLI receives that context, plus a fresh frame on each model turn while sharing. |
| Backup provider | Off by default and configured separately per hosted API. | A retry can send the same prompt, recent context, tool definitions and shared frame to the chosen backup. That provider handles subsequent tool results for this request. |
| Screen sharing | The display stream stays active until stopped. Idle frames are dropped. All displays combines the selected layout, including notifications. | A vision request can include everything visible in that frame. A tool that reads the interface can also return labels and positions. |
| Screen text | Apple Vision reads pixels from the current direct display streams on demand. The window picker is excluded. A standalone “Circle … on my screen” request runs locally outside Live and draws a temporary guide for one clear match. | The model or an approved tool requesting `inspectText` can receive up to 60 recognized lines, locations and confidence scores. Visible sensitive information can appear even if a field is inaccessible through Accessibility. Full Bypass permits local model-directed reads without an additional prompt. |
| App controls | With direct screen sharing and Full Bypass, standard chat can inspect the foreground app as a request starts and after a change. Live can refresh controls after model-driven app switches, document and tab actions, Finder navigation and named presses. | The selected model or enabled backup can receive up to 12 controls in each automatic chat observation. Live can receive up to 48 labeled controls with roles, positions, state and nearby section names on the shared display. This automatic summary excludes field values. Labels can contain private information. Explicit inspection can return more controls. |
| Hey Astra and Parakeet | Speech recognition runs locally after a separate model download. Partial recognition can adjust timing locally. Only a completed command can trigger input. Follow-ups last 20 seconds by default. Stay awake removes the timeout after waking. Nearby speech can trigger commands until you say “Astra, go to sleep” or stop listening. | Recognized requests follow the selected chat route. Model downloads contact the file hosts listed in [NOTICE.md](NOTICE.md). |
| Gemini Live | A separate conversation runs until ended. **Test Live** connects and closes after setup. | Google receives Live session configuration. During a conversation it also receives microphone audio, typed requests, enabled tool results and, when shared, a continuous sequence of display frames. |
| macOS voices | Installed voices read answer text on the Mac. | No AstraOne cloud speech request. |
| ElevenLabs | Dictation and spoken replies are optional. | Cloud dictation sends recorded audio. Speech synthesis sends answer text, including replies from a local model if enabled. |
| Connections | Rex returns session names and IDs to the selected model. Aside MCP tools can interact with your browser. | A2A sends delegated text to the configured agent, which may act on it. The model creates this text from context. The agent’s answer goes back to the model. Stop cannot undo remote work. |
| Incoming A2A | The opt-in loopback server keeps a temporary token and recent tasks in memory. One trusted client can read these tasks. Stop or rotate to clear them. | Each approved request shares text and recent same-context turns with the selected API or local model and returns the answer to the caller. No desktop tools, screen frames or personal chat history accompany it. |
| Software updates | Manual by default. Packaged builds offer scheduled checks and optional downloads on macOS. | Checking contacts GitHub for public release metadata. Downloading retrieves a compatible ZIP from GitHub. Neither request includes your chat or API keys. |
| MCP | Local tools run with the access of their process. The inbound server is off by default. | Connected services can receive tool arguments. Enabled external agents can read the most recent answer and request additional capabilities. |

A local model does not make a connected tool or signed-in CLI local. For local processing, choose a local server and Parakeet, leave cloud voice off, and review every connected tool. Earlier local commands and results, including file paths or text you asked Astra to type, can appear in later conversational context. Stop before switching to sensitive work.

## Personal Voice in 1.1 RC3

Choosing **Allow access** in Voice asks macOS for permission to use Personal Voice. AstraOne lists personal voices only after authorization. It saves the selected voice identifier and speed locally. macOS speaks the reply on this Mac. AstraOne does not export the voice or send its audio to ElevenLabs. Choosing ElevenLabs separately sends reply text to that service. Your model and sharing choices still determine what leaves the Mac when you ask a question.

## Local state

AstraOne normally stores preferences and its audit log under `~/Library/Application Support/AstraOne/`. An upgraded installation may use the old `Astra Dock` profile. Local recognition models live under `AstraOne/models/`.

- Named routines save the chosen name, browser and control labels locally. The original Aside shortcut saves a section and field label. Values supplied to local routines are excluded from saved routines and subsequent model chat history. The request can still appear in local History. A shared screen can show the entered text. Speech and screen providers follow the rules above.
- With navigation tracking enabled, Workspace retains the last supported navigation action, window identity, display bounds and session in memory for up to 30 seconds. A verified two-step workflow can suggest labels for five minutes. Use **Workspace → Clear context** to discard these, or remove saved routines in **Shortcuts**. During direct control sharing, Astra can prepare local text recognition using synthetic pixels. With Full Bypass, Astra checks the foreground app to prepare supported controls on focus changes.
- The last standard request’s timing stays in memory until replaced, cleared or quit. The timeline contains stage names, outcome and intervals. Numbered choices expire after 15 seconds. With Full Bypass and direct display sharing, Astra can request Accessibility readiness for a focused supported browser or Pages while you speak. This preparation reads no control labels and sends no input.
- `prefs.json` contains settings and connector configuration. Provider keys and bearer tokens use Electron `safeStorage` where available. The fallback is **base64 encoding without encryption**. Local server environment values and custom headers can be stored as plain text. Keep the entire profile private.
- `audit.log` records tool identifiers, argument hashes, timing, approval and result metadata. Desktop calls can record the action name, provider or local route, elapsed task time and most recent model round trip. Error strings may contain sensitive service details. Stop clears session context but leaves preferences and logs intact.
- Codex image input uses temporary files removed after the call. External clients, providers and tools have their own storage and retention behavior.

## Control access

Use **Settings → Privacy** to choose a display and review setup. Turn off automatic sharing and listening if you prefer to start them manually. Use **Settings → Connections** to disconnect tools and **MCP server** to stop inbound access or rotate its token. Use macOS **Privacy & Security** to revoke system grants.

[Report a security concern](SECURITY.md) · [Review control modes](docs/wiki/Agent-Mode.md)
