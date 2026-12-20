# Getting started

[Download AstraOne for macOS 13 or later](https://github.com/mrdulasolutions/AstraOne/releases/latest). In **Apple menu → About This Mac**, look for **Chip** (Apple silicon, `arm64`) or **Processor** (Intel, `x64`). Open the matching DMG, drag AstraOne to Applications and launch it from there. You can also [build from source](https://github.com/mrdulasolutions/AstraOne/wiki/Building).

If macOS warns about an Intel component on an M-series Mac, quit AstraOne and replace it with the [Apple silicon build](https://github.com/mrdulasolutions/AstraOne/releases/download/v1.0.0/AstraOne-1.0.0-arm64.dmg). [See the setup screens](https://github.com/mrdulasolutions/AstraOne/blob/main/docs/screenshots.md).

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
| Automation | Verify browser and Finder actions | Approve the named app when first requested. This is separate from setup. |

Automatic sharing and wake listening are enabled by default when ready. Uncheck **Start sharing and listening on launch** to opt out. **Stop** ends the current session.

## 3. Set up voice

Use Parakeet for local recognition. Download only the model you need. You can also skip voice and type. Finish setup, then try “Hey Astra, open Downloads in Finder.” Approve the action and look for the result beside the cursor.

## Choose a screen

Open the display selector or **Settings → Privacy**. **All displays** combines your monitors, including any notifications. If the layout changes, confirm the new set before resuming. The system window picker is view-only.

![Display and privacy settings](https://raw.githubusercontent.com/mrdulasolutions/AstraOne/main/docs/privacy.png)

## Software updates

In **Settings → About** choose **Check now** to compare your installed version with the latest stable release on GitHub. Packaged builds can **Check automatically** on startup and every six hours. On a signed Mac installation, **Download automatically** also stages a compatible update. Quit to apply it or choose **Restart now**. To leave background checks off, keep **Manual** selected.

[Fix a setup problem](https://github.com/mrdulasolutions/AstraOne/wiki/FAQ) · [Understand privacy](https://github.com/mrdulasolutions/AstraOne/blob/main/PRIVACY.md)
