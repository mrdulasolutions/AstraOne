# Providers and voice

Choose the agent name in the menu bar panel, then **Manage models**. Switching providers ends the current screen session and bypass grant.

| Route | Setup | What to check |
| --- | --- | --- |
| OpenAI, Anthropic, Gemini, Cerebras, Grok or OpenRouter | Save a key and pick a model ID. | Choose **Check connection**. A valid key does not guarantee quota, vision or tool support. |
| Ollama | Start the local API at `127.0.0.1:11434` and load a model. | Choose **Find installed models** and select a model with the capabilities you need. |
| LM Studio | Load a model and enable the local API at `127.0.0.1:1234`. | Select the exact installed model ID. |
| Codex CLI or Claude Code | Install the CLI separately, sign in and choose its provider. | Use `default` for the CLI’s model choice. The CLI can contact its own service. |

Start with a text-only request. For a vision test, share a display containing a non-sensitive window and ask what is visible. For a tool test, try a temporary highlight in Guide only.

## Cerebras

Cerebras and Benchmark are available in [AstraOne v2.0.0](https://github.com/mrdulasolutions/AstraOne/releases/tag/v2.0.0). [See the new controls](https://github.com/mrdulasolutions/AstraOne/blob/main/docs/screenshots.md#models).

In **Models**, choose **Cerebras**, enter your key and check the connection to load your account’s model IDs. Save your choice. The default is `qwen-3.8-27b`. For screens use a vision model. `gpt-oss-120b` receives text and available tool results only, with coordinate actions disabled. See the [Cerebras model list](https://api.cerebras.ai/public/v1/models).

## Compare tasks

Open **Settings → Benchmark** and run **Local controls** for an offline baseline. Select a saved API provider or local server and run the same four tasks against its model. The local baseline uses AstraOne’s command parser. Model runs use the tool router directly so simple commands cannot skip the model. The scenarios cover duplicate buttons, an exact field value, a verified two-step change and switching tabs.

The simulated browser supplies text labels and checks the resulting state. The four simulated tasks do not use personal windows, audio, images or conversation history. Times include tool routing and network waits. This test does not measure speech recognition, visual targeting or physical mouse movement. Each run allows two model requests per task, eight total. Stopping cancels remaining work. Already sent requests may incur charges.

**Run checks** tests 652 command phrases, 576 generated display targets and 150 simulated interactions. A successful check can mean refusing an unsafe or stale target.

**Run practice** uses an isolated Chromium window with generated page content. AstraOne runs 30 scenarios twice. Browser tests use the accessibility tree and check the result on the page. Safeguards test when action should stop. Routing checks only how commands are interpreted. It uses no provider or system input. This measures the practice page only. It does not measure native Mac controls or speech quality.

**Last request** shows elapsed time to each stage of the latest standard voice or text request. The starting point is the detected speech endpoint when available, otherwise receipt of the request. Approval time appears separately. “Unverified” means the app received an input request but Astra could not confirm the change.

[View the practice results and timing controls](https://github.com/mrdulasolutions/AstraOne/blob/main/docs/screenshots.md#benchmark)

## Working without opening the menu

- In a browser, try “Scroll down” followed by “A little more” or “The other way” within 30 seconds. A follow-up applies only to recent local scrolling, zoom or tab navigation in the same window and session. Commands such as typing, pressing a button or closing a tab cannot be replayed this way.
- In supported Chromium browsers Astra can manage tabs in a single existing background window. Bring the intended window forward if several are open. Opening a new window, keyboard input and other app actions can still change focus.
- When several enabled buttons match, click a numbered marker within 15 seconds. With standard hands-free listening you can also say “Number two” or a unique section name. In Gemini Live, click the marker. A change of target cancels the press. Press **⌘ Esc** to stop.
- To reuse a two-step request, open **Settings → Shortcuts → Aside routine**. Save the exact section and field label, for example **Summary** and **Project name**. With the page in front in Aside, say “Run routine with Blue Ridge” using standard voice. Astra presses **Show more** in Summary, checks the change, waits briefly for Project name, and fills it with Blue Ridge. It sends no submit command. The site may save changes automatically.
- Background problems show **Check Astra** in the menu bar. Select it for details. Required approvals can still open the panel.

## Backup provider

Each hosted API has its own key and model. Choose another API in Models, enter the key and model ID and choose **Save without switching**. Select the original provider and confirm a **Backup provider**. Removing a key clears its backup routes.

On rate limits, temporary service or network failures, or a 30-second initial timeout, AstraOne can send the same prompt, recent context, tool definitions and shared frame to the backup. It handles the rest of that request, including tool results. The next request tries the primary again. There is no fallback after a tool runs, on invalid credentials, or for local, CLI or Live sessions.

## Voice routes

- **Hey Astra** uses local speech recognition. In Voice, optionally allow the shorter wake phrase **Astra**. Enable **Stay awake** to keep accepting follow-ups beyond 20 seconds after waking. Say **Astra, go to sleep** to return to standby. While awake, nearby speech can issue commands, including in Full Bypass. Say **Astra, stop** or press **⌘ Esc**.
- **Dictate** inserts text into the composer. English recognition uses Parakeet Unified. Multilingual dictation can use Parakeet TDT v3. Each download takes roughly 670 MB. Selecting ElevenLabs sends recorded audio to its service.
- **Speak** uses the reply engine in Voice. Pick a macOS voice and speed for local playback, or select ElevenLabs to send answer text to its voice service. Try **Preview voice** and enable **Speak replies** for automatic playback.
- **Gemini Live** requires a Gemini key even with another chat provider selected. Choose voice only or add the screen. Speak over a response or type a correction to interrupt. End Live before switching providers.

## Personal Voice in AstraOne

1. On a supported Apple silicon Mac running macOS 14 or later, finish creating a voice and allow apps to use it in [Apple’s Personal Voice settings](https://support.apple.com/en-gb/guide/mac-help/mchl4b5f02ec/27/mac/27). Apple limits Personal Voice to personal, noncommercial use.
2. In AstraOne, open **Settings → Voice** and choose **macOS** for **Reply voice**. Select **Allow access** beside **Personal Voice** and respond to the macOS prompt.
3. Choose your voice under **Mac voice**. Choose **Preview voice** to hear a sample, then **Use voice** to save it. Turn on **Speak replies** for automatic playback. Gemini Live handles its own audio.
4. If the voice is missing, use **Open Settings** to check access for AstraOne in Accessibility → Personal Voice, then **Refresh**. If access is revoked, AstraOne shows the saved voice as unavailable. Choose a different voice or restore access.

[See the Voice screen](https://github.com/mrdulasolutions/AstraOne/blob/main/docs/screenshots.md#rc3-settings)

## Premium Mac voices

Open **Settings → Voice** and set **Reply voice** to **macOS**. Choose a voice under **Mac voice**. Look for installed Premium and Enhanced voices near the top of the list. Choose **Preview voice** to sample it, change the speed and turn on **Speak replies** for automatic playback. Playback is local and requires no API key.

For more voices, choose **Add voices…**. In System Settings, open the details next to **System voice** under **Accessibility → Read & Speak** (Spoken Content on older Macs). Download a voice, return to AstraOne and choose **Refresh**. [Apple’s voice guide](https://support.apple.com/guide/mac-help/mchlp2290/mac) explains the downloads. The available voices vary by language. This changes normal replies. Gemini Live has its own audio.

![Premium and Enhanced voices on a Mac](https://raw.githubusercontent.com/mrdulasolutions/AstraOne/main/docs/screenshots/mac-voices.png)

[Privacy details](https://github.com/mrdulasolutions/AstraOne/blob/main/PRIVACY.md) · [Tool connections](https://github.com/mrdulasolutions/AstraOne/wiki/MCP-Servers)
