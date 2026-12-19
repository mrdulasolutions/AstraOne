# A tour of AstraOne

[Installer](#installer) · [Setup](#setup) · [Menu bar](#menu-bar) · [Sharing](#sharing) · [Desktop actions](#desktop-actions) · [Settings](#settings)

This is the development build on [main](../README.md). Finder shows a mounted local DMG. The app windows come from a test profile with simulated displays, provider connections and browser actions. Select an image to see it at full size.

## Installer

Drag AstraOne onto Applications, then open it from there. [Download the installer for your Mac](https://github.com/mrdulasolutions/AstraOne/releases/latest).

<p align="center">
  <a href="installer.png"><img src="installer.png" width="680" alt="Finder window with AstraOne on the left and Applications on the right above the Blue Ridge Mountains"></a>
</p>

## Setup

Choose who receives your requests and how much of your screen to share. Each permission has a shortcut to its pane in System Settings. You can skip voice setup and type instead.

<p align="center">
  <a href="agent-setup.png"><img src="agent-setup.png" width="46%" alt="Agent setup with OpenRouter selected and a choice of display or window"></a>
  <a href="screenshots/setup-access.png"><img src="screenshots/setup-access.png" width="46%" alt="Screen Recording, Microphone and Accessibility with separate Open Settings buttons"></a>
</p>

<p align="center">
  <a href="screenshots/setup-voice.png"><img src="screenshots/setup-voice.png" width="52%" alt="Voice setup with Parakeet Unified, Parakeet v3, ElevenLabs and the Hey Astra wake phrase"></a>
</p>

## Menu bar

Open AstraOne to type a request or switch between a hosted model, a local model and an agent CLI.

<p align="center">
  <a href="astraone.png"><img src="astraone.png" width="46%" alt="AstraOne ready for a typed request with sharing off"></a>
  <a href="providers.png"><img src="providers.png" width="46%" alt="Provider picker with Ollama, Codex CLI, Claude Code and hosted models"></a>
</p>

## Sharing

Choose one display or all connected displays. Before Gemini Live starts, review what goes to Google and choose voice alone, a window or a display.

<p align="center">
  <a href="screenshots/display-choices.png"><img src="screenshots/display-choices.png" width="46%" alt="Display menu offering a built-in screen, a Studio display and both together"></a>
  <a href="screenshots/live-consent.png"><img src="screenshots/live-consent.png" width="46%" alt="Gemini Live disclosure explaining continuous audio and display sharing"></a>
</p>

## Desktop actions

Ask “Open a new tab in Aside” in **Ask first** mode. Inspect the proposed action, then allow it once or deny it. When the browser confirms the new tab, the cursor shows a checkmark and the result appears in the menu.

<p align="center">
  <a href="screenshots/tab-approval.png"><img src="screenshots/tab-approval.png" width="46%" alt="Approval request to open and verify a new tab in Aside"></a>
  <a href="screenshots/tab-result.png"><img src="screenshots/tab-result.png" width="46%" alt="Completed tab request and recent task history"></a>
</p>
<p align="center">
  <a href="action-pointer.png"><img src="action-pointer.png" width="405" alt="Astra pointer beside the confirmation Tab opened in Aside"></a>
</p>

## Settings

Adjust pointer movement and drawings in **General**. Choose a Mac voice or ElevenLabs in **Voice**, review data sharing in **Privacy**, or add Aside, Rex, Codex and A2A in **Connections**.

<p align="center">
  <a href="screenshots/general.png"><img src="screenshots/general.png" width="48%" alt="General settings for desktop control, pointer speed and annotations"></a>
  <a href="screenshots/voice.png"><img src="screenshots/voice.png" width="48%" alt="Voice settings for local dictation, spoken replies and wake listening"></a>
  <a href="privacy.png"><img src="privacy.png" width="48%" alt="Privacy settings showing what leaves the Mac"></a>
  <a href="screenshots/mcp.png"><img src="screenshots/mcp.png" width="48%" alt="Connections settings with Aside, Rex, Codex, A2A and MCP"></a>
</p>

For local spoken replies, [choose a Premium or Enhanced voice](wiki/Connectors.md#premium-mac-voices), preview the sound and select your preferred speed.

<p align="center">
  <a href="screenshots/mac-voices.png"><img src="screenshots/mac-voices.png" width="640" alt="Mac voice picker with installed Premium and Enhanced voices first"></a>
</p>

In **Agent to agent**, send work to an A2A peer or accept requests on this Mac. The example below uses a placeholder address. [Set up a connection](wiki/MCP-Servers.md#exchange-tasks-with-an-agent).

<p align="center">
  <a href="screenshots/a2a.png"><img src="screenshots/a2a.png" width="640" alt="A2A controls to check an agent card, send a task and enable incoming requests"></a>
</p>

In **Models**, save a second provider without switching. Select it as a backup to allow retries. **About** links to the developer, guides and project on GitHub. This development session shows manual update checks. Signed installations also offer automatic downloads.

<p align="center">
  <a href="screenshots/models.png"><img src="screenshots/models.png" width="48%" alt="Models settings showing an optional backup provider"></a>
  <a href="screenshots/about.png"><img src="screenshots/about.png" width="48%" alt="About AstraOne with MR Dula Solutions and project links"></a>
</p>

[First-run guide](wiki/Getting-Started.md) · [Desktop control](wiki/Agent-Mode.md) · [Privacy](../PRIVACY.md) · [Back to AstraOne](../README.md)
