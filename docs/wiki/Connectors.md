# Providers and voice

Choose the agent name in the menu bar panel, then **Manage models**. Switching providers ends the current screen session and bypass grant.

| Route | Setup | What to check |
| --- | --- | --- |
| OpenAI, Anthropic, Gemini, Grok or OpenRouter | Save a key and pick a model ID. | Choose **Check connection**. A valid key does not guarantee quota, vision or tool support. |
| Ollama | Start the local API at `127.0.0.1:11434` and load a model. | Choose **Find installed models** and select a model with the capabilities you need. |
| LM Studio | Load a model and enable the local API at `127.0.0.1:1234`. | Select the exact installed model ID. |
| Codex CLI or Claude Code | Install the CLI separately, sign in and choose its provider. | Use `default` for the CLI’s model choice. The CLI can contact its own service. |

Start with a text-only request. For a vision test, share a display containing a non-sensitive window and ask what is visible. For a tool test, try a temporary highlight in Guide only.

## Voice routes

- **Hey Astra** uses local speech recognition. In Voice, optionally allow the shorter wake phrase **Astra**. During the follow-up window, nearby speech can also issue requests. Say **Astra, stop** or press **⌘ Esc**.
- **Dictate** inserts text into the composer. English recognition uses Parakeet Unified. Multilingual dictation can use Parakeet TDT v3. Each download takes roughly 670 MB. Selecting ElevenLabs sends recorded audio to its service.
- **Speak** sends reply text to ElevenLabs. Check automatic speech before working with private data.
- **Gemini Live** requires a Gemini key even with another chat provider selected. Choose voice only or add the screen. Speak over a response or type a correction to interrupt. End Live before switching providers.

[Privacy details](https://github.com/mrdulasolutions/AstraOne/blob/main/PRIVACY.md) · [Tool connections](https://github.com/mrdulasolutions/AstraOne/wiki/MCP-Servers)
