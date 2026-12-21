# Developer guide

Start with [build requirements](BUILDING.md) and [contribution guidelines](CONTRIBUTING.md). The application runs in Electron. The supported development path is macOS on Apple silicon.

## Follow a request

```mermaid
flowchart TD
  A[Typed or transcribed request] --> B[Renderer and preload]
  B --> C[Main process router]
  C --> D{Local command?}
  D -->|Yes| E[Tool registry]
  D -->|No| F[Provider or CLI]
  F -->|Tool request| E
  E --> G[Scope and approval checks]
  G --> H[Desktop or MCP handler]
  H --> I[Audit and result]
  I -->|Model task| F
  I -->|Local command| J[Reply]
  F -->|Answer| J
```

1. `src/renderer/overlay.js` owns the composer, approval card and in-memory turns. `src/preload/preload.js` exposes the IPC bridge. Validate inputs in the main process even if the renderer already checked them.
2. `src/shared/commands.js` recognizes complete, standalone commands. The main process recomputes the plan from the prompt. A recognized command reaches the tool loop without a provider call or screen frame.
3. `src/main/agents/router.js` owns one active run, a 90-second budget and up to eight model turns. Chat requests consume a fresh frame through `src/main/screen.js`. Tool output and screen content are untrusted.
4. `src/main/tools/registry.js` translates tools for the provider. `permissions.js` resolves policies and cross-server escalation. `src/main/agents/session.js` scopes the in-memory bypass grant without a timer. The inbound server never inherits it.
5. `src/main/tools/builtins/desktop.js` validates arguments, waits for the action cursor and checks cancellation before input. A raw dispatch returns `verified: false`. `applications.js` uses catalog bundle IDs and fixed scripts for browser tabs and the Blank template in Pages. Never interpolate user text into these scripts.
6. `src/main/tools/auditLog.js` records outcome metadata and argument hashes. Avoid putting input content, credentials or raw provider responses in errors.

## Components

| Area | Entry points and responsibilities |
| --- | --- |
| Windows and menu | `src/main/index.js` manages lifecycle, shortcuts, permissions and IPC. `menu.js` owns the tray and idle companion. `guide.js` draws temporary annotations. |
| Cursor | `src/main/actionPointer.js` and `src/preload/actionPointer.js` coordinate display-local motion and outcome labels. Only the sequence ID returns from the animation. Never send typed content to this window. |
| Native bridge | `native/access.mm` implements preflight checks, Accessibility inspection and window anchors. `build/access.cjs` builds the Node-API module for both Mac architectures. |
| Displays | `src/main/display.js` selects sources. `displayLayout.js` maps logical coordinates, including negative origins and gaps. `src/renderer/screen.js` owns tracks and sampled frames. |
| Providers | `src/main/providers/catalog.js` contains defaults. `connection.js` handles connection checks. `cli.js` starts CLI planners with separate working directories. The OpenAI, Anthropic and OpenRouter adapters normalize tool calls. |
| Speech | `src/main/speech/` contains model manifests, validation, a utility process and intent parsing. `src/renderer/pcm.js` and `speech.js` manage audio and local transcription. |
| Live | Each connection owns a session ID. The renderer waits for microphone data and the first requested video frame before showing ready. `src/main/providers/live.js` handles Gemini audio, frames, interruptions and function calls separately from the chat loop. Live and inbound MCP share the main process desktop dispatch path. |
| Integrations | `src/main/tools/mcpClient.js` handles outbound connections. `src/main/server/astraMcpServer.js` provides the opt-in authenticated loopback endpoint. |
| Mac controls | `src/shared/commands.js` routes local instructions. The Finder adapter uses Spotlight and Apple events. A worker calls `native/controls.inc` for AX controls and focused text insertion. |
| A2A | `src/main/a2a/` contains the JSON-RPC client, loopback server and task lifecycle. The incoming approval path is separate from the desktop router. |
| Updates | `src/main/updates.js` compares stable GitHub tags, chooses a matching asset and feeds Electron’s macOS updater. |

## Change a tool

For coordinate actions, `native/pointer.inc` hit-tests the target using Accessibility and checks the window ID, owner and bounds again after the animation. It posts window-relative input to that process. This relies on the undocumented macOS `CGEventSetWindowLocation` symbol and the window number field for scroll events. Retest on each macOS update. If the symbol is absent, coordinate actions fail without moving the system mouse. Named controls still use Accessibility.

Keep its schema, runtime validation and approval preview consistent. Declare its effect as `read`, `write` or `exec`. Check its exposure to chat, Live and inbound MCP independently. Verify a denied request, an expired grant and Stop while work is pending. Test view-only and Guide only explicitly for desktop changes.

For a provider, keep credentials in the main process, propagate abort signals, and test requests against a stub. For a new speech model, pin the download revision and validate file lengths and hashes. Document download size and license.

## How v1 chooses a target

`src/main/desktopTools.js` defines the provider-facing aliases. Standard adapters preserve the original function call in the model transcript and canonicalize the action before permission checks and dispatch. Keep aliases out of the registry so external tools and permission configuration stay unchanged. Only a pre-dispatch validation failure gets one correction. A screen scope refusal, uncertain write or execution failure must never cause automatic replay.

With direct sharing and a local Bypass grant, the router reads at most 12 relevant controls in parallel with frame acquisition. The first observation of each Chromium browser in a display session can take up to 2.8 seconds to let the browser expose its accessibility tree. Subsequent observations have a 600 ms budget. With a direct share and Full Bypass, partial speech can request foreground Accessibility readiness without sending text or acting. Neither permission alone authorizes automatic app inspection. Local parser sequences are bounded to two operations, with a fresh focus and scope check before field entry.

The [v1 plan](docs/v1-plan.md) tracks the trial. `src/main/grounding.js` ranks labels and section names before the context limit. A rank is a suggestion. The native worker resolves an enabled, visible match in the current app and rechecks it after pointer travel. An inspection can be partial. An input event with `verified: false` cannot establish success.

`inspectText` reads pixels from the active direct stream. Use a display ID from the layout or a rectangle in full-frame 0–1000 coordinates. The renderer crops the corresponding video track and Apple Vision reads the region locally. A model requesting this tool can receive the extracted text. Keep that text out of logs. `locateText` draws a guide and returns only status. Neither operation presses a target.

The native worker can hold references to two through nine matching press targets for 15 seconds. Only a local or Live request can offer this choice. The renderer receives a request ID and count. An explicit selection must still pass a fresh scan and checks on identity, geometry, focus and ancestry. A stale choice cannot be used to press a replacement control.

The workflow parser accepts the original Aside shortcut and named routines validated by `src/main/routines.js`. Workspace pins short navigation corrections and two-step workflows to a window and display session. Only a successfully verified pair can suggest reusable labels. App profiles in `src/shared/appSkills.js` guide ranking and prompt construction. They grant no permissions.

The optional Aside routine stores a section and field label. The parser builds exactly two web-scoped operations from the saved labels and a fresh value. It uses the same approval and verification path as a spoken two-step command. A missing field can trigger another read, never a repeated press.

## Test matrix

For a background check, use `npm run check` and `npm run benchmark:targets`. Interactive Electron tests can take focus, briefly surface another app when a test window closes, and be affected by mouse movement. Run those tests on an available desktop with a test profile.

The in-app **Run practice** benchmark uses an isolated hidden Chromium window and generated content. It checks routing, browser accessibility and page outcomes. The separate four-task comparison can contact a provider. See [Benchmark](docs/screenshots.md#benchmark) for sample results.


| Command | Coverage |
| --- | --- |
| `npm run test:practice` | 30 scenarios and 60 variants in hidden Chromium with no provider or real desktop input |
| `npm run test:workspace` | Hidden Settings UI and preload with simulated IPC for Personal Voice consent, preview, saving, revocation, app guides, saved routines and history isolation plus the real practice results view. Set `ASTRA_WORKSPACE_PREVIEW` to an existing output directory to capture all Settings tabs with synthetic data. Both hidden tests accept `ASTRA_ASAR` pointing to a packaged app.asar. |
| `npm run benchmark:targets` | Generated controls on three mixed-scale layouts, comparing first-48 inclusion with ranked inclusion and checking point accuracy |
| `ASTRA_SYNTHETIC_SPEECH=1 npm run check` | Include the optional macOS speech timing fixture. Install local speech models first. Measures audio time to a boundary, excluding recognition compute and task time. |
| `npm run check` | Repository metadata and links, direct dependency licenses, Node unit tests |
| `node scripts/chrome-smoke.cjs` | Optional macOS test with a temporary local Chrome profile. Exercises labeled fields, Unicode typing, password field exclusion and a button press. Requires Accessibility. |
| `node scripts/chrome-smoke.cjs --demo` | Runs the three commands displayed in the local voice demo against an isolated Chrome profile. Checks both fields and the result screen. |
| `npm run test:finder` | Opens a temporary Finder window and verifies selection of a scratch file on macOS. Requires Automation access to Finder. |
| `npm run test:aside` | Optional real Aside CLI tool discovery through an independent A2A SDK server and MCP. Requires Aside on PATH. No browser actions. |
| `npm run test:activation` | macOS foreground changes through Electron. Opens or switches to Finder, Chrome and Aside. Requires both browsers. |
| `npm run test:browser-actions -- Aside` | macOS browser actions on each connected display. Substitute `Chrome` for Aside. Append a logical width such as `3440` to select a display. Add `--single` after the width to test single-display coordinates and rejection of button and field actions on the other screen. |
| `npm run test:cursor` | Optional macOS test. Uses Accessibility to send clicks and wheel events only to a temporary test window on each monitor. Leave the physical mouse still for the position assertion. |
| `npm run test:pointer` | Isolated cursor renderer, display edges, labels and cancellation |
| `npm run test:desktop` | Temporary profile, simulated providers and permissions, onboarding, approval and screen flows |
| `npm run test:startup` | Menu lifecycle, sharing, wake startup, and single/all display switches with synthetic streams and a simulated Gemini transport |
| `npm run test:voice` | Generated speech through the audio worklet and actual local recognizer with simulated actions |

The browser actions suite needs Accessibility and Automation permission. It opens a temporary window in your regular browser profile and serves an editor on loopback. Leave the window in front and avoid using the keyboard or mouse until the test finishes. The suite checks window placement, activation, a Show more button nested beneath 27 accessibility groups after 950 entries, three adjacent targets, duplicate and disabled labels, field entry, selection, font size, highlight, underline, link navigation and tab IDs. It checks the requested cursor destination with a simulated animation delay. Use `test:pointer` for the renderer and `test:cursor` for native event delivery. These tests use controlled content and do not send your desktop to a model.

Run Electron tests one at a time in a logged-in macOS desktop session. Install both speech models before the startup and voice suites. Unit tests do not replace checking an approved command in a real browser. Never use production credentials or private screen contents as fixtures.

## Design references

Permission handling drew on [Freefall](https://github.com/walidboulanouar/freefall/blob/67d375713405aab12cea4bc5eadab121d822af71/app/Sources/FreefallApp/AppState.swift), [OpenSkydive](https://github.com/Anil-matcha/open-skydive/blob/fcdd8cf1420445654f815dd14036e631b7596b92/app/Sources/OpenSkydiveClient/PermissionAdvance.swift) and [OpenSky](https://github.com/saadkamal/opensky/blob/4c1b65e199a25457c8016cfb10d27100ceb5aba6/app/permissions.js). See [attribution](NOTICE.md) for bundled components and [brand assets](brand/README.md) for icon sources.
