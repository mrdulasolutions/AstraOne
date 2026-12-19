# Changelog

## Unreleased

Changes on `main` since the [Astra Dock v0.1.0 snapshot](https://github.com/mrdulasolutions/AstraOne/releases/tag/v0.1.0).

### Desktop experience

- Open AstraOne from the macOS menu bar. Set up an agent, permissions and voice, then manage them in Settings.
- Share one or multiple displays, draw temporary guides and follow the action cursor. The cursor distinguishes dispatched input from a verified result.
- Target supported apps by name and verify new tabs in Aside, Chrome, Safari, Edge and Brave.
- Interrupt a task with a new instruction or press **⌘ Esc** to stop it. Review the scope of the optional Full Bypass session, which has no time limit, before using it.

### Voice, providers and tools

- Wake AstraOne with local Parakeet speech recognition. Use Gemini Live for two-way conversations and optional display streaming.
- Keep follow-ups active until told to sleep, and choose macOS or ElevenLabs for spoken replies.
- Add a backup API provider for initial model outages. Tool actions are never replayed on a backup.
- Set up Aside, Rex, Codex or an outbound A2A 1.0 text handoff in Connections.
- Choose hosted providers, local servers or signed-in CLI clients. Check connections and discover models from Settings.
- Connect MCP tools or expose selected capabilities through the opt-in loopback server.

### Upgrading from Astra Dock

- The macOS bundle ID stays the same. If AstraOne has no profile yet, it can reuse an existing Astra Dock profile. Review sharing, listening and tool settings before your first task.
- The current source uses the Apache License, Version 2.0. See [NOTICE](NOTICE) and [third-party notices](NOTICE.md).
