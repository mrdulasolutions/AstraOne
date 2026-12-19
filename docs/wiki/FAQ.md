# Troubleshooting

## Screen Recording says allowed but sharing never starts

Open **Permissions** and check the running app’s name and location. Enable that copy in the matching macOS pane, return and use **Try sharing**. If macOS requests a restart, use **Quit & Reopen**. Choose an attached display. Sharing is confirmed by a delivered frame. A development Electron host and a signed copy may have separate permissions.

## The cursor appears but nothing changes

Check the action label. Input sent means AstraOne dispatched the event. Check the target window, dismiss any blocking dialog and move the panel away from the proposed target. Enable Accessibility and share a full display for pointer input. Guide only and the system picker restrict actions.

## A tab could not be confirmed

Check the browser before repeating the command. If prompted, choose **Open Automation** and enable the browser under AstraOne. Try the standalone command “Open a new tab in Aside” with the browser installed. No display share is required for that direct route.

## The welcome phrase gets no response

Finish setup and check Microphone access, the local model download and wake listening status. Try **⌘ Shift Space**. If a cloud dictation engine or Live is active, finish that session and select local speech recognition.

## My model accepts text but rejects the screen

Check the exact provider and model ID. Use **Check connection** or local model discovery, then test text, vision and tools separately. Remove personal details and keys from error reports. [Compare routes](https://github.com/mrdulasolutions/AstraOne/wiki/Connectors).

## A monitor was disconnected

AstraOne stops the affected stream. In Privacy choose the remaining display or confirm **All displays** again. Recheck the layout before approving input.

[Report a bug](https://github.com/mrdulasolutions/AstraOne/issues/new/choose) · [Report a security concern privately](https://github.com/mrdulasolutions/AstraOne/blob/main/SECURITY.md)
