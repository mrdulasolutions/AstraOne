<p align="center">
  <img src="brand/social-preview.jpg" width="100%" alt="AstraOne — The open-source, model-independent AI control layer for macOS.">
</p>
<p align="center">
  <a href="https://github.com/mrdulasolutions/AstraOne/actions/workflows/ci.yml"><img src="https://github.com/mrdulasolutions/AstraOne/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI on main"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache_2.0-4645dc" alt="Apache License 2.0"></a>
  <img src="https://img.shields.io/badge/macOS-13%2B-242536" alt="macOS 13 and later">
</p>

<p align="center">
  <a href="#quick-start">Get started</a> ·
  <a href="docs/wiki/Use-Cases.md">Use cases</a> ·
  <a href="docs/screenshots.md">See the app</a> ·
  <a href="docs/wiki/Getting-Started.md">Setup</a> ·
  <a href="docs/wiki/Connectors.md">Models</a> ·
  <a href="PRIVACY.md">Privacy</a> ·
  <a href="DEVELOPER.md">Architecture</a> ·
  <a href="CONTRIBUTING.md">Contribute</a> ·
  <a href="SPONSOR.md">Sponsor</a>
</p>

**AstraOne is the open-source, model-independent AI control layer for macOS.**

**“Hey Astra, go to the third tab.”** Then **“Scroll down.”** Then **“A little more.”**

Keep your hands on the keyboard while Astra works across your Mac. Open an app, find a file, expand a section on a page or fill a field by name. Follow Astra’s own cursor, interrupt by voice, or press **⌘ Esc** to stop.

Everyday commands can run locally. For tasks that need a model, choose OpenAI, Claude, Gemini, Cerebras, Grok or OpenRouter. Connect Codex or Claude Code, or use Ollama or LM Studio on your Mac.

### Download for macOS

**[Download v1.0.0 for Apple silicon](https://github.com/mrdulasolutions/AstraOne/releases/download/v1.0.0/AstraOne-1.0.0-arm64.dmg)** · [Download for Intel Macs](https://github.com/mrdulasolutions/AstraOne/releases/download/v1.0.0/AstraOne-1.0.0-x64.dmg) · [Release notes and checksums](https://github.com/mrdulasolutions/AstraOne/releases/tag/v1.0.0)

Both installers are signed and notarized. Open **Apple menu → About This Mac** and look for **Chip** or **Processor**. Choose Apple silicon for any Apple M-series chip. [Seeing a macOS 28 compatibility warning?](docs/wiki/FAQ.md#why-does-macos-say-an-update-is-required)

## Try AstraOne 1.1 RC3

Keep writing in Pages and say **“Select the second tab in Aside without switching apps.”** Ask **“What can I do here?”** to explore 16 app guides. Save the steps you repeat in a browser and supply a different value each time.

Say **“Hey Astra”** and watch the cursor pulse as Astra listens. Prefer to hear a reply? On supported Macs, preview your own Apple Personal Voice before choosing it for local playback.

[Download the 1.1 RC3 prerelease](https://github.com/mrdulasolutions/AstraOne/releases/tag/v1.1.0-rc.3) · [Tour all 11 Settings tabs](docs/screenshots.md#rc3-settings) · [Try the new commands](docs/v1.1-plan.md#try-the-local-candidate)

<p align="center">
  <a href="docs/screenshots/rc3/workspace.png"><img src="docs/screenshots/rc3/workspace.png" width="48%" alt="Explore commands for Aside in Workspace"></a>
  <a href="docs/screenshots/rc3/routines.png"><img src="docs/screenshots/rc3/routines.png" width="48%" alt="Reuse a browser routine with a new project name"></a>
</p>

## One command, two matching buttons

Say **“Click Show more.”** If two buttons match, Astra can mark them on the page. Click a marker or say **“Number two”** with standard hands-free listening. Astra checks that the same control is still there before pressing it.

<p align="center">
  <a href="docs/wiki/Use-Cases.md#try-an-aside-routine"><img src="docs/screenshots/numbered.png" width="810" alt="Astra’s numbered choices preview on a project brief with matching Show more buttons under Summary and Delivery"></a>
</p>

**Make it a routine.** Save **Summary** and **Project name** in Shortcuts. With the example open in Aside, say **“Run routine with Blue Ridge.”** Astra expands Summary, verifies the change and fills in the name. You decide when to submit.

[Try the offline example](docs/wiki/Use-Cases.md#try-an-aside-routine) · [See the settings and result](docs/screenshots.md#aside-routine) · [See all screenshots](docs/screenshots.md)

## Give Astra a task

You’re halfway through a proposal in Pages when a revised budget arrives. Leave your cursor in the draft and say one command at a time.

> “Hey Astra, show budget.pdf in Downloads.”<br>
> “Switch to Pages.”<br>
> “Type Review the revised budget before Friday in Pages.”

Astra selects the file in Finder, brings your draft back and types where you left off. These commands work locally without a model key.

### Fill out a project brief by voice

<p align="center">
  <a href="docs/wiki/Use-Cases.md#fill-a-form-in-chrome"><img src="docs/screenshots/voice-form.png" width="100%" alt="Three voice commands to fill a project name, enter a city and create a brief in Chrome"></a>
</p>

After [setup](#quick-start), open the [local demo](docs/wiki/Use-Cases.md#fill-a-form-in-chrome) in Chrome. Say the three commands on the page and check the completed brief. No account or screen sharing is needed.

### Where else can Astra help?

| When you want to… | Try saying… | Setup |
| --- | --- | --- |
| [Open a browser tab hands-free](docs/wiki/Use-Cases.md#make-a-reading-list) | “Open a new tab in Aside.” | Local command · Automation |
| Expand an answer in your browser | “Click the Show more button on Google.” | Local command · Accessibility · Choose among matches |
| Close just the active tab | “Close the current tab in Aside.” | Local command · Automation · Keeps the last tab open |
| [Find a misplaced document](docs/wiki/Use-Cases.md#find-a-file-while-writing) | “Find files named budget.” | Local command · Spotlight |
| [Compare two monitors](docs/wiki/Use-Cases.md#compare-two-displays) | “Read both revision dates and circle the newer one.” | Vision and tools · All displays |
| [Talk through a chart](docs/wiki/Use-Cases.md#talk-through-a-changing-screen) | “What changed when I switched from monthly to weekly?” | Gemini Live · Voice + display |
| [Hear your writing out loud](docs/wiki/Use-Cases.md#listen-to-a-draft) | “Rewrite that paragraph in two sentences.” | Chat model · Speak replies |
| [Get a second opinion](docs/wiki/Use-Cases.md#delegate-a-second-opinion) | “Ask the connected agent to shorten our kickoff agenda.” | Tool-capable model · A2A |

<p align="center">
  <img src="docs/astraone.png" width="43%" alt="AstraOne menu with voice, sharing and approval controls">
  &nbsp;&nbsp;
  <img src="docs/providers.png" width="43%" alt="Model menu with hosted, local and CLI options">
</p>

**Choose how much control to hand over.** Start in **Ask first** and review each desktop action. Use **Full Bypass** for an uninterrupted session or **Guide only** when you want Astra to point things out while you drive.

[See the approval flow](docs/screenshots.md#desktop-actions) · [Compare models](docs/wiki/Connectors.md) · [What leaves your Mac?](PRIVACY.md)

## Quick start

1. Check **Apple menu → About This Mac**. Choose Apple silicon for an Apple M-series chip or Intel for an Intel processor. Both builds require macOS 13 or later.
2. Open the downloaded DMG, drag **AstraOne** into **Applications**, then open it there.
3. Select a model or skip that step. Follow the [permission guide](docs/wiki/Getting-Started.md) and choose the display you want Astra to see.

### Your first voice command

You can try a direct command without an API key. Skip model setup, allow microphone access and download Parakeet Unified in **Voice**. Enable wake listening and say **“Hey Astra, open a new tab in Safari.”** You can also type the request from the menu bar. Approve the action. macOS may also ask for Automation permission. AstraOne runs the command locally and checks with Safari that the new tab opened. You can leave screen sharing off.

<p align="center"><img src="docs/action-pointer.png" width="405" alt="The Astra cursor confirming a new tab in Aside"></p>

This also works with Aside, Chrome, Edge and Brave. A green check means the browser confirmed the result. **Click sent** means only that the input reached the desktop. [How desktop control works](docs/wiki/Agent-Mode.md)

### Give Astra a view of your screen

Choose a [model that supports vision and tools](docs/wiki/Connectors.md), allow Screen Recording and share a display. Allow Accessibility for clicks and typing. Try these requests with a document or app you’re comfortable sharing.

| What you want to do | What to ask |
| --- | --- |
| Start a draft | “Create a blank document in Pages.” |
| Work in a browser | “Click the search box and type ‘quarterly report’.” |
| Work across two monitors with **All displays** | “Which of these two documents has the later revision date? Circle it.” |
| Work in a document | “Switch to Word.” Then, with the document focused, “Type Meeting notes in Word.” |

Astra leaves your pointer where you put it. An app can still come to the front or take keyboard focus. On mixed Retina and external displays, Astra maps controls across the layout in macOS Displays. Zoom in or share a single display for small targets.

For hands-free requests, enable the microphone and set up local **Hey Astra** recognition in Voice. Sharing and wake listening can start automatically once enabled and ready. Turn on **Stay awake** for follow-ups without a timer. Say **“Astra, go to sleep”** to return to wake-word listening. Nearby speech can trigger requests while awake.

Keep working in the app you’re using. Astra leaves the menu closed after background commands and flags problems with **Check Astra** in the menu bar. Open **History** for recent requests or enable **Speak replies**. Required approvals can still open the panel.

For continuous conversation, choose **Gemini Live** from the provider menu and confirm **Voice + display** or **Voice + all displays**. Check the green microphone and display status before speaking. **Settings → Voice → Test Live** checks the connection without sending audio, video or chat.

[First-run guide](docs/wiki/Getting-Started.md) · [Build a signed local copy](BUILDING.md) · [Resolve permission problems](docs/wiki/FAQ.md)

## Choose how Astra works

| Capability | Options |
| --- | --- |
| Hosted models | OpenAI, Anthropic, Gemini, Cerebras, Grok and OpenRouter |
| Signed-in CLIs | Codex CLI and Claude Code |
| Local models | Ollama and LM Studio |
| Voice | Local Parakeet recognition, macOS Premium and Enhanced voices, optional ElevenLabs dictation and speech, Gemini Live conversations |
| Screens | One display, all connected displays, or a view-only system picker on supported Macs |
| Tools | Connect local or remote MCP servers, or expose selected AstraOne tools on loopback |
| Agents | Exchange A2A 1.0 text tasks, follow live progress, send follow-ups and cancel work |

Pick an installed **Premium** or **Enhanced** Mac voice in [Voice settings](docs/wiki/Connectors.md#premium-mac-voices). Preview it, adjust the speed and turn on **Speak replies** to hear answers locally.

In **Models**, save a second API key with **Save without switching**. Choose a backup for the primary provider to retry temporary outages. In **Connections**, add Aside, list Rex sessions, set up Codex or exchange text tasks with another agent. Watch [A2A tasks](docs/wiki/MCP-Servers.md#exchange-tasks-with-an-agent) live, send follow-ups and approve incoming requests on this Mac.

Model support for images and tools varies. [Compare providers](docs/wiki/Connectors.md) · [Configure MCP and A2A](docs/wiki/MCP-Servers.md)

## Try Astra before giving it a real task

Open **Settings → Benchmark → Run practice**. Version 1.0 tries 16 requests in an isolated Chromium window. The [1.1 preview](docs/v1.1-plan.md#read-the-benchmark) runs 74 requests across 30 scenarios. Watch how it handles duplicate buttons, delayed fields, disabled controls and focus changes. No microphone, personal windows or model credits are involved.

<p align="center">
  <a href="docs/screenshots.md#benchmark"><img src="docs/screenshots/practice.png" width="490" alt="Practice results for eight paired scenarios, with verification times and zero model calls"></a>
</p>

The score describes the practice page. For everyday tasks, expand **Last request** to see where the time went. To compare a provider with local commands, run the separate [four-task benchmark](docs/wiki/Connectors.md#compare-tasks). Hosted runs may incur charges.

## Stay in control

Press **⌘ Esc** to stop work, end sharing and listening, and revoke temporary grants. Closing the menu leaves active sessions running.

**Ask first** is the default for desktop actions. **Full Bypass** lets a user-initiated task use enabled tools without a time limit for this session, including tools that send or delete data. Choose **Require approval** to turn it off. Quitting clears the grant. macOS permissions and separate requests from external agents still apply. Stop cannot undo completed actions.

A standard chat request can send a fresh frame of the selected display to your model on each turn. Gemini Live can stream microphone audio and display frames continuously. When sharing with Full Bypass, Astra can also give the model a fresh list of controls in the foreground app after it opens a window or presses a button. [Review data flows](PRIVACY.md) before sharing sensitive material.

## Keep AstraOne up to date

Open **Settings → About → Software updates** to check the latest stable GitHub release. Signed Mac builds can check automatically or download a verified update and install it when you quit. Manual checks are the default.

## Installer

<p align="center">
  <a href="docs/screenshots.md"><img src="docs/installer.png" width="680" alt="AstraOne in Finder with a star trail pointing toward the Applications folder"></a>
</p>

[Tour setup, screen sharing, approvals and settings](docs/screenshots.md).

## Work on AstraOne

Use macOS 13 or later, Xcode Command Line Tools, Node.js 22.12 or newer and npm. CI uses Node 24.

```sh
git clone https://github.com/mrdulasolutions/AstraOne.git
cd AstraOne
npm ci
npm start
```

```sh
npm run check
npm run benchmark:targets
```

Interactive Electron tests can take focus and move test windows between displays. Run them when the desktop is free. See the [testing guide](DEVELOPER.md).

[Report a bug or suggest a workflow](https://github.com/mrdulasolutions/AstraOne/issues/new/choose) · [Developer guide](DEVELOPER.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [Security reports](SECURITY.md) · [Wiki](https://github.com/mrdulasolutions/AstraOne/wiki)

## Sponsor AstraOne

Help fund local speech recognition and testing across Mac apps. [Support AstraOne with USDC on Base or Bitcoin](SPONSOR.md).

## License

Copyright © 2027 [Carolina Super Intelligence](https://mrdula.solutions), a DBA of MR Dula Enterprise, LLC.

Licensed under the [Apache License, Version 2.0](LICENSE). See [NOTICE](NOTICE) and [third-party notices](NOTICE.md) for attribution and separate component terms.
