<p align="center">
  <img src="src/renderer/assets/brand/app.png" width="108" alt="">
</p>

<h1 align="center">AstraOne</h1>

<p align="center"><strong>Ask by voice. See where Astra points. Decide when it acts.</strong></p>
<p align="center">
  <a href="https://github.com/mrdulasolutions/AstraOne/actions/workflows/ci.yml"><img src="https://github.com/mrdulasolutions/AstraOne/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI on main"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache_2.0-4645dc" alt="Apache License 2.0"></a>
  <img src="https://img.shields.io/badge/macOS-13%2B-242536" alt="macOS 13 and later">
</p>

<p align="center">
  <a href="docs/screenshots.md">Screenshots</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="docs/wiki/Getting-Started.md">Setup</a> ·
  <a href="docs/wiki/Connectors.md">Models</a> ·
  <a href="PRIVACY.md">Privacy</a> ·
  <a href="DEVELOPER.md">Architecture</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

AstraOne is an open-source macOS menu bar assistant. Ask about a window, have Astra circle a control, or let it act in another app. Follow the Astra cursor and interrupt a task by speaking or typing a correction.

<p align="center">
  <img src="docs/astraone.png" width="43%" alt="AstraOne menu with voice, sharing and approval controls">
  &nbsp;&nbsp;
  <img src="docs/providers.png" width="43%" alt="Model menu with hosted, local and CLI options">
</p>

> [!IMPORTANT]
> **Development preview.** This page describes the source on `main`. The older Astra Dock release predates this interface. Build from source to try the current version. Apple silicon is the tested target.

## Quick start

Use macOS 13 or later, Xcode Command Line Tools, Node.js 22.12 or newer and npm. CI uses Node 24.

```sh
git clone https://github.com/mrdulasolutions/AstraOne.git
cd AstraOne
npm ci
npm start
```

1. **Agent** — choose a provider. For a local chat model, start Ollama or LM Studio and choose **Find installed models**.
2. **Permissions** — allow only the capabilities you want. Sharing and wake listening can start automatically once enabled and ready. Turn off **Start sharing and listening on launch** for manual control.
3. **Voice** — install local speech recognition when prompted, or use the keyboard. Open the menu bar icon to begin.

[First-run guide](docs/wiki/Getting-Started.md) · [Build a signed local copy](BUILDING.md) · [Resolve permission problems](docs/wiki/FAQ.md)

## Installer preview

<p align="center">
  <a href="docs/screenshots.md"><img src="docs/installer.png" width="680" alt="AstraOne in Finder with a star trail pointing toward the Applications folder"></a>
</p>

This is the Finder window from a local DMG. The redesigned installer hasn't shipped yet. [Tour setup, screen sharing, approvals and settings](docs/screenshots.md).

## Try three requests

| Ask Astra | What happens |
| --- | --- |
| “Open a new tab in Aside.” | A local command asks the browser to create a tab and checks the result. No model or shared display is needed for this command. |
| “Circle the search field and tell me what it searches.” | In **Guide only**, a vision model can draw a temporary marker on a shared screen. |
| “Click the search field.” | In **Ask first**, inspect the target before approving. The cursor glides to the location and pulses when it sends input. |

<p align="center"><img src="docs/action-pointer.png" width="405" alt="Cursor preview with a verified new tab in Aside"></p>

A green check indicates a confirmed outcome. **Click sent** means the input reached the desktop. The destination app may still need to respond. [How desktop control works](docs/wiki/Agent-Mode.md)

## Choose how Astra works

| Capability | Options |
| --- | --- |
| Hosted models | OpenAI, Anthropic, Gemini, Grok and OpenRouter |
| Signed-in CLIs | Codex CLI and Claude Code |
| Local models | Ollama and LM Studio |
| Voice | Local Parakeet recognition, optional ElevenLabs dictation and speech, Gemini Live conversations |
| Screens | One display, all connected displays, or a view-only system picker on supported Macs |
| Tools | Connect local or remote MCP servers, or expose selected AstraOne tools on loopback |

Model support for images and tools varies. [Compare providers](docs/wiki/Connectors.md) · [Configure MCP](docs/wiki/MCP-Servers.md)

## Stay in control

Press **⌘ Esc** to stop work, end sharing and listening, and revoke temporary grants. **⌘ Shift Space** starts a voice request. Closing the menu leaves active sessions running.

**Ask first** is the default for desktop actions. **Full Bypass** lets a user-initiated task use enabled tools for 15 minutes, including tools that send or delete data. macOS permissions and separate requests from external agents still apply. Stop cannot undo completed actions.

A standard chat request can send a fresh frame of the selected display to your model on each turn. Gemini Live can stream microphone audio and display frames continuously. [Review data flows](PRIVACY.md) before sharing sensitive material.

## Work on AstraOne

```sh
npm run check
npm run test:pointer
npm run test:desktop
```

[Developer guide](DEVELOPER.md) · [Contributing](CONTRIBUTING.md) · [Unreleased changes](CHANGELOG.md) · [Security reports](SECURITY.md) · [Wiki](https://github.com/mrdulasolutions/AstraOne/wiki)

## License

Copyright © 2027 [Carolina Super Intelligence](https://mrdula.solutions), a DBA of MR Dula Enterprise, LLC.

Licensed under the [Apache License, Version 2.0](LICENSE). See [NOTICE](NOTICE) and [third-party notices](NOTICE.md) for attribution and separate component terms.
