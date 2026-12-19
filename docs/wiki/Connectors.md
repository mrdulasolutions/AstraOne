# Providers and voice

Choose the agent name in the menu bar panel, then **Manage models**. Switching providers ends the current screen session and bypass grant.

| Route | Setup | What to check |
| --- | --- | --- |
| OpenAI, Anthropic, Gemini, Grok or OpenRouter | Save a key and pick a model ID. | Choose **Check connection**. A valid key does not guarantee quota, vision or tool support. |
| Ollama | Start the local API at `127.0.0.1:11434` and load a model. | Choose **Find installed models** and select a model with the capabilities you need. |
| LM Studio | Load a model and enable the local API at `127.0.0.1:1234`. | Select the exact installed model ID. |
| Codex CLI or Claude Code | Install the CLI separately, sign in and choose its provider. | Use `default` for the CLI’s model choice. The CLI can contact its own service. |

Start with a text-only request. For a vision test, share a display containing a non-sensitive window and ask what is visible. For a tool test, try a temporary highlight in Guide only.

## Backup provider

Each hosted API has its own key and model. Choose another API in Models, enter the key and model ID and choose **Save without switching**. Select the original provider and confirm a **Backup provider**. Removing a key clears its backup routes.

On rate limits, temporary service or network failures, or a 30-second initial timeout, AstraOne can send the same prompt, recent context, tool definitions and shared frame to the backup. It handles the rest of that request, including tool results. The next request tries the primary again. There is no fallback after a tool runs, on invalid credentials, or for local, CLI or Live sessions.

## Voice routes

- **Hey Astra** uses local speech recognition. In Voice, optionally allow the shorter wake phrase **Astra**. Enable **Stay awake** to keep accepting follow-ups beyond 20 seconds after waking. Say **Astra, go to sleep** to return to standby. While awake, nearby speech can issue commands, including in Full Bypass. Say **Astra, stop** or press **⌘ Esc**.
- **Dictate** inserts text into the composer. English recognition uses Parakeet Unified. Multilingual dictation can use Parakeet TDT v3. Each download takes roughly 670 MB. Selecting ElevenLabs sends recorded audio to its service.
- **Speak** uses the reply engine in Voice. Pick a macOS voice and speed for local playback, or select ElevenLabs to send answer text to its voice service. Try **Preview voice** and enable **Speak replies** for automatic playback.
- **Gemini Live** requires a Gemini key even with another chat provider selected. Choose voice only or add the screen. Speak over a response or type a correction to interrupt. End Live before switching providers.

## Premium Mac voices

Open **Settings → Voice** and set **Reply voice** to **macOS**. Choose a voice under **Mac voice**. Installed Premium and Enhanced voices appear first after System default. Choose **Preview voice** to sample it, change the speed and turn on **Speak replies** for automatic playback. Playback is local and requires no API key.

For more voices, choose **Add voices…**. In System Settings, open the details next to **System voice** under **Accessibility → Read & Speak** (Spoken Content on older Macs). Download a voice, return to AstraOne and choose **Refresh**. [Apple’s voice guide](https://support.apple.com/guide/mac-help/mchlp2290/mac) explains the downloads. The available voices vary by language. This changes normal replies. Gemini Live has its own audio.

![Premium and Enhanced voices on a Mac](https://raw.githubusercontent.com/mrdulasolutions/AstraOne/main/docs/screenshots/mac-voices.png)

[Privacy details](https://github.com/mrdulasolutions/AstraOne/blob/main/PRIVACY.md) · [Tool connections](https://github.com/mrdulasolutions/AstraOne/wiki/MCP-Servers)
