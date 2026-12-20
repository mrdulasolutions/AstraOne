# Architecture

The menu bar and overlay run in Electron. An isolated renderer handles input and media. The main process owns providers, credentials, approvals, native control and tool registration. Speech recognition runs in a separate utility process.

| Request | Route |
| --- | --- |
| Standalone supported app command | Local intent parser → router → approval → native handler → verification |
| Chat | Selected provider → tool registry → approval policy → handler → fresh frame if shared |
| Gemini Live | Audio and optional display stream → Live provider → allowed desktop functions |
| Inbound MCP | Loopback authentication → enabled tool → applicable human approval → handler |

The action cursor receives coordinates, action type and optional catalog app name. Spatial actions wait for its arrival at the target. Tab actions and keyboard shortcuts can run during the animation. The idle pointer follows the Mac cursor when that preference is enabled. Stop cancels pending work and closes visual feedback.

[Detailed architecture and tests](https://github.com/mrdulasolutions/AstraOne/blob/main/DEVELOPER.md) · [Privacy and storage](https://github.com/mrdulasolutions/AstraOne/blob/main/PRIVACY.md) · [Source tree](https://github.com/mrdulasolutions/AstraOne/tree/main/src)
