# Desktop actions

## Pick a control mode

| Mode | Behavior |
| --- | --- |
| Guide only | Enables guidance and read tools. Desktop control and write or execution tools are unavailable. |
| Ask first | Review each desktop action. Other tools follow the policy in Settings. |
| Full Bypass | After confirmation, enabled tools in user-initiated tasks can run without another in-app approval. There is no countdown. |

Bypass can include typing, sending data, modifying files or deleting data via a connected tool. macOS permission prompts still apply. External MCP and A2A requests never inherit the grant. Choose **Require approval** to turn it off. Changing providers, ending a display session or quitting also clears it. The separate per-server approval in Ask first still lasts 15 minutes. **⌘ Esc** also ends live media and cancels the task.

## Follow the cursor

For a mouse request, check the proposed location before approving. Astra’s cursor glides to the target independently of yours. Check the action label for the result. **Click sent** reports an input event. A check on **Tab opened** means the browser confirmed the change. If the result is uncertain, check the destination before retrying.

Native actions can target named apps. For a keyboard or inspection request without an app name, follow the focus prompt. Typing stops if the active window changes. The cursor never displays the text it types.

Change its speed, disable idle following or hide it entirely under **Settings → General**. Screen drawings have independent controls.

## Direct commands and model tasks

Try these one at a time by voice or from the menu bar. Recognized commands can run locally without screen sharing or a model key outside Live.

| Say | What happens |
| --- | --- |
| “Open Downloads in Finder.” | Finder opens the folder. macOS can ask for Automation permission the first time. |
| “Show budget.pdf in Downloads.” | Select the named file in Finder without opening it. |
| “Find files named project plan.” | Spotlight searches your home folder for indexed names and returns up to eight paths. |
| “Switch to Pages.” | Astra looks up the app by name. Relaunch AstraOne to detect newly installed apps. |
| “Type Project kickoff in Word.” | With a document open, insert text at the current selection in Microsoft Word. |
| “Fill the City field in Chrome with Asheville.” | Replace the contents of a uniquely labeled, editable City field in the active browser window. |
| “Press the Save button in TextEdit.” | Target a named control the app exposes through Accessibility. |
| “Create a blank document in Pages.” | Create one unsaved Blank document and verify its template and document ID. |
| “Open a new tab in Safari.” | Ask the browser to create a tab and confirm the change. |
| “Close the current tab in Aside.” | Close the active tab by ID and check that every other tab remains. Astra leaves the last tab open. |
| “Click the Show more button on Google.” | Look for one enabled control named Show more in the active browser. Astra can offer numbered choices and checks that the target stays in place during cursor travel. |

### When two buttons match

Astra can mark two to nine matching buttons for 15 seconds. Click a marker. With standard hands-free listening you can also say “Number two” or name a unique section. In Gemini Live, use the marker. If the original window, control or position changes, Astra stops. A number from an expired request cannot select that old control.

[Try the local example](https://github.com/mrdulasolutions/AstraOne/wiki/Use-Cases#try-an-aside-routine) · [See the illustrated walkthrough](https://github.com/mrdulasolutions/AstraOne/blob/main/docs/screenshots.md#aside-routine)

### Try in the v1 candidate

- “Click Show more under Summary in Aside then fill the Project name field with Blue Ridge.” Astra verifies the first step before looking for a uniquely labeled field in the same browser. In Ask first, approve each action separately. No form submission is requested.
- “Go to the third tab.” With a supported Chromium browser in front, try “Next tab” and “Again”.
- “Scroll down.” Follow with “A little more” or “The other way” within 30 seconds in the same browser window and session in 1.1. Only scrolling, zoom and tab navigation support these follow-ups.
- “Select the second tab in Aside without switching apps.” Keep a single visible Aside window fully within one selected display. You can keep working in another app.
- “What can I do here?” Try this in standard mode. Find the app guides in **Workspace** and edit named routines under **Shortcuts**.
- When you change providers or end a shared Gemini Live session, review the destination and display. Choose **Resume sharing** to start a new direct stream or **Keep off** to continue without screen input. Full Bypass must be enabled again separately.
- “Click Show more under AI Overview in Aside.” Astra looks for the named section on the page. If the section is missing from Accessibility, specify a different visible label.
- “Switch to the next tab in Aside.” Astra checks the new active tab by ID. Numbered tabs start at one.
- “Toggle underline in Pages.” Select text first. Verify the formatting before repeating a toggle.
- “Circle Create on my screen.” Enable screen drawings and directly share the display in a control mode. Astra reads visible text from the live stream and circles a single confident match. If there are several matches, narrow the display or use a longer label.
- “Hey Astra, cancel.” During local hands-free use this cancels the task and leaves listening available. Use **⌘ Esc** for an emergency stop.

For typing, place the insertion point where the text should go. An existing selection can be replaced. Named controls depend on accessible labels. If there are several matches or a field is protected, check the target yourself. When possible, Astra reads back only the inserted range to verify typing. Some editors accept input without confirming it. Check the result before repeating the command.

Astra can open tabs in Aside, Chrome, Safari, Edge and Brave on macOS. The verified close command supports Aside, Chrome, Edge and Brave.

When a model opens an app or presses a named control during screen sharing with Full Bypass, Astra checks which app is still in front and reads its controls again. This helps with tasks like opening a menu and choosing an item from it. Some apps expose only part of their interface to macOS. In Ask first, Astra can request permission to inspect the controls.

Gemini Live can press a named control directly. Astra checks for a change in the control and waits for a later frame before continuing. A later frame alone cannot confirm that the action worked.

Other requests use your [selected provider](https://github.com/mrdulasolutions/AstraOne/wiki/Connectors). Pointer input requires a shared display. The Astra cursor sends events to the target window without moving the system pointer. Follow-cursor behavior applies only while idle. Some apps ignore events while inactive, and typing can still switch focus. If a target window moves during an action, Astra stops the click. Check the result before repeating it.

An approval can bring up the menu temporarily. Successful background requests stay in History. Enable **Speak replies** for audible feedback. **Check Astra** in the menu bar signals a background issue or an unverified result without taking keyboard focus.

Send a new instruction to interrupt a running chat task. Stop cannot reverse work an app has already accepted. [Read about session data](https://github.com/mrdulasolutions/AstraOne/blob/main/PRIVACY.md).
