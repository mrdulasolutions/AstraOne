# Changelog

## [2.0.0](https://github.com/mrdulasolutions/AstraOne/releases/tag/v2.0.0) · Stable

- Say “Show numbers” to choose a control. Astra checks the active window, selected display and target again before input. More desktop operations report whether the result was verified.
- Teach local speech a name, save a voice shortcut or build a browser workflow with up to five expandable sections and a fresh field value.
- Pair a trusted Chromium page for background control. The optional [extension](extensions/astra-browser/README.md) limits access to one active tab.
- Share one app or exclude apps on one display using a view-only stream. Apply the filter before starting a new share.
- Run draft and review in parallel. Add an optional encrypted project brief, an A2A reviewer or text from a confirmed MCP read.
- Check permissions and recent actions, run 1,378 offline checks or practice 30 scenarios in a hidden window.
- Includes Personal Voice, app guides and browser routines from the 1.1 preview. See the [2.0 tour and limitations](docs/v2.md).

## [1.1.0-rc.3](https://github.com/mrdulasolutions/AstraOne/releases/tag/v1.1.0-rc.3) · Prerelease

The first public 1.1 preview includes the changes from both local candidates below.

- Use Apple Personal Voice for spoken replies on supported Macs after granting access. [Set it up](docs/wiki/Connectors.md#personal-voice-in-astraone).
- Preview a Mac voice before saving it. AstraOne combines the native voice list with older installed voices and flags a missing selection if you revoke access.
- [Tour all 11 Settings tabs](docs/screenshots.md#rc3-settings), including Workspace, browser routines and offline practice.

## 1.1.0-rc.2 · Local candidate

- Say “Hey Astra” for a listening pulse beside the cursor. Look for working, review, choice and reply indicators without opening the menu.
- Start each pointer movement from Astra’s current position. Keyboard, folder and tab actions stay in place. A short handoff replaces long cross-display travel.
- Try “Open the Legacy Lane folder on the desktop.” Finder now separates the name from the spoken location and rejects ambiguous matches.
- Say “Click on the plus button.” Astra prefers visible plus controls, checks common accessible names and offers numbered choices for matching buttons. It rechecks the actual label before pressing.

## 1.1.0-rc.1 · Local candidate

- Ask “What can I do here?” for commands specific to the current app. Explore all 16 guides in Workspace.
- Correct recent navigation within 30 seconds in the same window. Ask Astra to change tabs in one background Chromium window while you keep typing elsewhere.
- Verify presses against the intended control. When a field is slow to appear, read again without repeating the press.
- Keep up to 12 editable browser routines on this Mac. Save suggested labels after a verified workflow, then supply a new value every time.
- Run 30 practice scenarios with grouped results, individual outcomes and timing. [See the trial guide](docs/v1.1-plan.md#try-the-local-candidate).

## [1.0.0](https://github.com/mrdulasolutions/AstraOne/releases/tag/v1.0.0) · Stable

- Control your Mac by voice or text. Find controls by name and section, resolve duplicate matches with numbered choices, and follow short navigation commands with “A little more.”
- Keep results in History, follow Astra’s cursor on the selected displays and interrupt an action by voice or with **⌘ Esc**.
- Save a two-step Aside routine, connect Cerebras for chat or backup, inspect request timing and run eight offline practice scenarios.
- Choose the Apple silicon update on M-series Macs even when the installed Intel copy is running through Rosetta. Settings points to the native installer, and local installs detect the Mac’s processor.
- Check every packaged Mach-O file for the intended CPU before signing. Run native module checks and the test suite on Apple silicon and Intel macOS runners.

[Get started](docs/wiki/Getting-Started.md) · [See the app](docs/screenshots.md) · [Compatibility help](docs/wiki/FAQ.md#why-does-macos-say-an-update-is-required)

## [1.0.0-rc.5](https://github.com/mrdulasolutions/AstraOne/releases/tag/v1.0.0-rc.5) · Prerelease

The first public v1 candidate includes the changes from local trials 1–4 below. [Download for Mac](https://github.com/mrdulasolutions/AstraOne/releases/tag/v1.0.0-rc.5) or [browse the screenshots](docs/screenshots.md).

- Keep background results and errors in the menu bar. Opening the menu is explicit except for setup and required interactions such as approvals. Keep the Astra pointer visible through listening, Live, menu changes and fast tab actions.
- Try “Go to the third tab”, “Scroll down”, “A little more” or “Zoom in” in a supported browser. Navigation follow-ups expire after 15 seconds. Chromium tab automation checks the exact window and tab IDs. Shortcuts can run while the cursor animates.
- Prepare the focused browser or Pages during permitted voice sessions. Give cold browser controls time to appear. Live can reuse a frame captured after an action while Accessibility checks the result.
- Pick a numbered match when the same control appears in several places. Astra rechecks the original control before pressing. Save a two-step Aside routine in Shortcuts.
- Check the last standard request’s timing in Benchmark. Run eight offline practice scenarios with two phrasings each in a hidden Chromium window.

### 1.0.0-rc.4 · Local trial

- Keep the menu and Settings on the display where you clicked AstraOne, even when focus or the status title changes.
- Keep tasks, screen sharing and Full Bypass running when macOS reports unchanged display geometry. Actual changes to the shared layout still stop the session.
- Fix Cerebras HTTP 400 responses with Full Bypass by combining the system instructions in one message.

### 1.0.0-rc.3 · Local trial

- Select Cerebras in Models, check the key against your account’s model list and choose a model for chat or backup.
- Compare local commands and configured chat models in **Settings → Benchmark**. Four simulated tasks report success, latency and request counts without using the desktop.

### 1.0.0-rc.2 · Local trial

- Ask Astra to open an explicitly named browser section and fill a named field. Supported sequences run locally and stop if the first action cannot be confirmed.
- Use short requests like “Next tab” and “Fill the City field with Asheville” in the front browser.
- Standard providers and Gemini Live now have dedicated tools for buttons, fields, app inspection and tab selection. Standard chat can correct a malformed desktop request once before execution.
- With Full Bypass and direct display sharing, standard chat can receive a short list of relevant controls alongside a live frame. Checks run together to reduce waiting.
- After changing providers or manually ending a shared Live session, choose **Resume sharing** or **Keep off**. The earlier Bypass grant ends.
- Desktop audit entries include the action type and, for standard requests, the route and timing.

### 1.0.0-rc.1 · Local trial

- Ask for a button by its section. Astra ranks matching controls across the selected displays, checks the target again before acting and waits for changes in the app.
- Say “Circle Create on my screen” to locate a unique label using Apple Vision on the active display stream. Astra can read a smaller region at stream resolution.
- Switch Chromium tabs by position and verify the resulting tab ID. Use app-specific shortcuts for selections, Finder views, Mail and Preview.
- Short commands can finish sooner. Dictation allows longer pauses. “Hey Astra, cancel” interrupts a local task while keeping hands-free listening available.
- Guard against duplicate input in chat and Gemini Live. Drop stale work when interrupted and ask for a new frame after a desktop action.

See the [v1 plan and validation notes](docs/v1-plan.md) for test coverage and remaining field checks.

## [0.6.0](https://github.com/mrdulasolutions/AstraOne/releases/tag/v0.6.0) — 2026-12-18

AstraOne is the open-source, model-independent AI control layer for macOS. This is the first AstraOne release since [Astra Dock v0.1.0](https://github.com/mrdulasolutions/AstraOne/releases/tag/v0.1.0).

### Desktop experience

- Open AstraOne from the macOS menu bar. Set up an agent, permissions and voice, then manage them in Settings.
- Share one or multiple displays, draw temporary guides and follow the action cursor. The cursor distinguishes dispatched input from a verified result.
- Keep actions on the selected display. Switching the shared monitor reconnects Gemini Live with the new view. Empty macOS display notifications no longer stop All displays.
- Open installed apps, navigate Finder, search with Spotlight, press named controls and fill fields or type into focused editors by voice.
- Check for stable GitHub releases in About. Opt in to scheduled checks or automatic signed updates on quit.
- Target supported apps by name and verify new tabs in Aside, Chrome, Safari, Edge and Brave.
- Interrupt a task with a new instruction or press **⌘ Esc** to stop it. Review the scope of the optional Full Bypass session, which has no time limit, before using it.

### Voice, providers and tools

- Wake AstraOne with local Parakeet speech recognition. Use Gemini Live for two-way conversations and optional display streaming.
- Keep follow-ups active until told to sleep, and choose macOS or ElevenLabs for spoken replies.
- Preview installed Premium and Enhanced Mac voices first. Open system voice downloads and refresh the list without restarting AstraOne.
- Add a backup API provider for initial model outages. Tool actions are never replayed on a backup.
- Set up Aside, Rex and Codex. Exchange A2A 1.0 text tasks in both directions, stream progress, follow up and cancel work. Approve incoming requests separately.
- Choose hosted providers, local servers or signed-in CLI clients. Check connections and discover models from Settings.
- Connect MCP tools or expose selected capabilities through the opt-in loopback server.

### Upgrading from Astra Dock

- The macOS bundle ID stays the same. If AstraOne has no profile yet, it can reuse an existing Astra Dock profile. Review sharing, listening and tool settings before your first task.
- The current source uses the Apache License, Version 2.0. See [NOTICE](NOTICE) and [third-party notices](NOTICE.md).
