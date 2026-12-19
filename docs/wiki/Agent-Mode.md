# Desktop actions

## Pick a control mode

| Mode | Behavior |
| --- | --- |
| Guide only | Enables guidance and read tools. Desktop control and write or execution tools are unavailable. |
| Ask first | Review each desktop action. Other tools follow the policy in Settings. |
| Full Bypass | After confirmation, enabled tools in user-initiated tasks can run without another in-app approval. There is no countdown. |

Bypass can include typing, sending data, modifying files or deleting data via a connected tool. macOS permission prompts still apply. External MCP requests never inherit the grant. Choose **Require approval** to turn it off. Changing providers, ending a display session or quitting also clears it. The separate per-server approval in Ask first still lasts 15 minutes. **⌘ Esc** also ends live media and cancels the task.

## Follow the cursor

For a mouse request, check the proposed location before approving. AstraOne glides to the target. The real mouse moves at dispatch. Check the action label for the result. **Click sent** reports an input event. A check on **Tab opened** means the browser confirmed the change. If the result is uncertain, check the destination before retrying.

Native actions can target named apps. For a keyboard or inspection request without an app name, follow the focus prompt. Typing stops if the active window changes. The cursor never displays the text it types.

Change its speed, disable idle following or hide it entirely under **Settings → General**. Screen drawings have independent controls.

## Direct commands and model tasks

“Open a new tab in Safari” and “Switch to Notes” are examples of local commands. The tab action supports Aside, Chrome, Safari, Edge and Brave on macOS. Other requests use your [selected provider](https://github.com/mrdulasolutions/AstraOne/wiki/Connectors). Pointer input requires a shared display.

Send a new instruction to interrupt a running chat task. Stop cannot reverse work an app has already accepted. [Read about session data](https://github.com/mrdulasolutions/AstraOne/blob/main/PRIVACY.md).
