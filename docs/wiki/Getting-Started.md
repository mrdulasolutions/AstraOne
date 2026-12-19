# Getting started

The current interface is available from [source](https://github.com/mrdulasolutions/AstraOne/wiki/Building). The older Astra Dock download has a different setup flow.

## 1. Choose your agent

![Agent selection](https://raw.githubusercontent.com/mrdulasolutions/AstraOne/main/docs/agent-setup.png)

Pick a [provider](https://github.com/mrdulasolutions/AstraOne/wiki/Connectors), then choose **Use model**. OpenRouter and other hosted accounts use their own billing and credentials. Use an installed CLI or local model server if you prefer. Skip setup to try a local command first.

## 2. Choose permissions

Each row has a shortcut to its macOS settings. Return to AstraOne after granting access. Check which app is listed. Running from source can show Electron instead of AstraOne.

| Permission | Purpose | How to check |
| --- | --- | --- |
| Screen Recording | Read the display you choose | Start sharing and look for **Sharing** after a frame arrives. |
| Microphone | Voice requests and hands-free listening | Download the selected speech model and look for listening status. |
| Accessibility | Pointer, keyboard and inspection | Enable the running copy and return to setup. |
| Automation | Verify browser actions | Approve the named browser when first requested. This is separate from setup. |

Automatic sharing and wake listening are enabled by default when ready. Uncheck **Start sharing and listening on launch** to opt out. **Stop** ends the current session.

## 3. Set up voice

Use Parakeet for local recognition. Download only the model you need. You can also skip voice and type. Finish setup, then try “Hey Astra, open a new tab in Aside” with Aside installed. Approve the action and look for the result beside the cursor.

## Choose a screen

Open the display selector or **Settings → Privacy**. **All displays** combines your monitors, including any notifications. If the layout changes, confirm the new set before resuming. The system window picker is view-only.

![Display and privacy settings](https://raw.githubusercontent.com/mrdulasolutions/AstraOne/main/docs/privacy.png)

[Fix a setup problem](https://github.com/mrdulasolutions/AstraOne/wiki/FAQ) · [Understand privacy](https://github.com/mrdulasolutions/AstraOne/blob/main/PRIVACY.md)
