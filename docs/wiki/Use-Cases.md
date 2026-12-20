# What can I do with AstraOne?

Start with **Ask first** so you can see what Astra plans to do. Use **⌘ Shift Space**, say “Hey Astra” or type in the menu bar. Give one command at a time. Press **⌘ Esc** to end the session.

| Task | What you need |
| --- | --- |
| [Try an Aside routine](#try-an-aside-routine) | RC5, Aside, Accessibility and the local example |
| [Fill a form in Chrome](#fill-a-form-in-chrome) | Accessibility and the local example |
| [Find a file while writing](#find-a-file-while-writing) | Finder, Spotlight and an open document |
| [Make a reading list](#make-a-reading-list) | A supported browser and Automation access |
| [Compare two displays](#compare-two-displays) | Screen Recording and a vision model |
| [Talk through a changing screen](#talk-through-a-changing-screen) | Gemini Live, microphone and display sharing |
| [Listen to a draft](#listen-to-a-draft) | A chat model and an installed Mac voice |
| [Delegate a second opinion](#delegate-a-second-opinion) | A trusted A2A 1.0 peer |

## Try an Aside routine

Use **1.0.0-rc.5** from [the source repository](https://github.com/mrdulasolutions/AstraOne#work-on-astraone). This example works with standard voice or text and requires Accessibility. You can leave screen sharing off. Keep **Ask first** selected to review each action.

1. Open the [local project brief](https://github.com/mrdulasolutions/AstraOne/blob/main/examples/aside-routine.html) in Aside. From the repository folder, run `open -a Aside examples/aside-routine.html`.
2. With both sections closed, try “Click Show more”. If Astra offers markers, click the one over Delivery. The City field should appear. Choose **Start over**.
3. In **Settings → Shortcuts**, set **Section** to `Summary` and **Field label** to `Project name`. Select **Save**, then **Done**.
4. Bring the example back to the front. Say “Run routine with Blue Ridge”. Check that Project name contains Blue Ridge and Delivery stays closed. Astra stops after filling the field.
5. Choose **Start over** before trying another value. Choose **Remove** in Shortcuts to delete the saved labels.

![Aside example after filling Blue Ridge, with Delivery still closed](https://raw.githubusercontent.com/mrdulasolutions/AstraOne/main/docs/screenshots/routine-result.png)

The example stores nothing and has no submission step. A real site might save a field automatically. A saved routine remembers the two labels and can run on any matching page in the foreground Aside window. Check the page before approving.

## Fill a form in Chrome

The [sample project form](https://github.com/mrdulasolutions/AstraOne/blob/main/examples/voice-control.html) runs locally. Start AstraOne, allow Accessibility and open the file in Chrome from the repository folder.

```sh
open -a "Google Chrome" examples/voice-control.html
```

![Local project form with three commands](https://raw.githubusercontent.com/mrdulasolutions/AstraOne/main/docs/screenshots/voice-form.png)

1. “Fill the Project name field in Chrome with Blue Ridge.”
2. “Fill the City field in Chrome with Asheville.”
3. “Press the Create brief button in Chrome.”

Chrome should display **Brief created** with both values. Say “Press the Start over button in Chrome” to try again. You can run these commands without an API key or screen sharing outside Live. The page itself sends no network requests. For other sites, use the exact field label. If multiple fields share a name, focus the one you want before dictating.

## Find a file while writing

Say “Create a blank document in Pages.” macOS may ask for Automation permission. Astra requests the Blank template and checks for one new document. If you already have a draft, place the insertion point where you want to continue. Try “Find files named budget.” Spotlight returns up to eight matching paths from your home folder. When you know the filename, say “Show budget.pdf in Downloads” using a file you actually have. Finder selects the item without opening it.

Return with “Switch to Pages.” Then say “Type Review the revised budget before Friday in Pages.” Check the inserted text. A selected passage can be replaced. To work in a different editor, focus its document and use that app’s name.

## Make a reading list

Say “Open a new tab in Aside.” Check for a new tab and a confirmation from the browser. Safari, Chrome, Edge and Brave also support this command. If macOS asks for Automation permission, approve the intended browser.

![Astra confirms a new Aside tab](https://raw.githubusercontent.com/mrdulasolutions/AstraOne/main/docs/action-pointer.png)

For a longer task, share the display with a model that supports vision and tools. Try “Read the titles of the three visible articles and type a numbered reading list into my open TextEdit document.” Check each proposed action. A **Click sent** label confirms dispatch only.

## Compare two displays

Open two versions of a public document, one on each monitor. Make both revision dates readable. In **Settings → Privacy**, select **All displays**. Hide unrelated windows and notifications first. Use **Guide only** with a model that supports vision and tools.

> “Which version has the later revision date? Read both dates and circle the newer one.”

Astra uses the arrangement in macOS Displays, including different scaling, heights and offsets. If you need to target a small control on an ultrawide monitor, try sharing that monitor alone. Check the annotation against the dates on screen. Switch back to one display when you finish.

Use the display selector in the menu or **Settings → Privacy**. The menu bar shows the display number or **All displays**. In a screen-sharing Gemini Live session, changing displays ends the old conversation and reconnects. Wait for the new display name and microphone status before speaking. Switching ends Full Bypass. Recent requests remain visible locally, and Astra starts new model context for the selected screen.

For a named click or keystroke, bring the target window onto the shared display first. If the app has windows on both monitors, focus the one you want. Changing the selection does not move your windows.

## Talk through a changing screen

You can check the connection first using **Settings → Voice → Test Live**. This sends setup information only. Choose **Gemini Live** in the provider menu, review the notice and select **Voice + display** or **Voice + all displays**. Wait for the green microphone and display status. **Voice only** has no desktop tools. Google receives live microphone audio and display frames. Open a sample chart and ask “What changed when I switched from monthly to weekly?” Change the chart, then interrupt with “Focus on the last two weeks.” End Live when finished.

## Listen to a draft

Choose **Settings → Voice → macOS** and preview a [Premium or Enhanced voice](https://github.com/mrdulasolutions/AstraOne/wiki/Connectors#premium-mac-voices). Enable **Speak replies** and ask your chat model to rewrite a short sample paragraph. Listen for awkward phrasing, then dictate a correction. For local processing, use Parakeet with an installed local model and leave cloud tools off.

## Delegate a second opinion

Connect an [A2A agent](https://github.com/mrdulasolutions/AstraOne/wiki/MCP-Servers#exchange-tasks-with-an-agent) and check its agent card. Under **Send directly to this agent**, try “Suggest two ways to shorten our project kickoff agenda.” Use **Follow up** to ask for a 20-minute version. If the peer supports streaming, watch the task status as it works.

To reverse direction, enable **Accept requests on this Mac** and connect a trusted local client. Approve the text before the selected model answers. Incoming A2A tasks have no access to your desktop or chat history. Use the separate MCP server to expose selected tools.

[Get started](https://github.com/mrdulasolutions/AstraOne/wiki/Getting-Started) · [Explore settings](https://github.com/mrdulasolutions/AstraOne/blob/main/docs/screenshots.md) · [Review privacy](https://github.com/mrdulasolutions/AstraOne/blob/main/PRIVACY.md)
