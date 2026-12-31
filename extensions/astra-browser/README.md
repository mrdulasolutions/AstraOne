# AstraOne · Paired page

Pair one trusted HTTPS page with AstraOne on this Mac. The selected tab can stay open in the background while you work in another app.

## Connect

1. In AstraOne open **Settings → Connections → Pair a browser tab**. Choose **Show extension in Finder**.
2. In Aside, Chrome, Brave or Edge, open Extensions, enable Developer mode, choose **Load unpacked** and select the `astra-browser` folder containing `manifest.json`. Requires Chromium 116 or newer.
3. Keep one regular browser window entirely on a display selected in AstraOne. Leave your trusted page open as its active tab. Skip private browsing, sensitive pages and sign-in forms.
4. Choose that browser in AstraOne and select **Get code**. Copy the code and paste it only in the AstraOne extension popup for the target page within two minutes. Select **Pair this page**. An **ON** badge indicates that the connection is active.
5. Use standard voice or text with local commands and desktop control enabled. Try “Inspect the paired page” for a count of available controls, “Click Show more on the paired page” or “Fill the Project name field with Blue Ridge on the paired page”.

The label must match one visible button or editable text field. Nested frames and shadow roots are outside the search. Only use this on a page you trust. A site controls what happens after a click or edit. A field may save or transmit text immediately. Never enter secrets or personal information.

## Disconnect

Select **Disconnect paired page** in the extension or **Disconnect** in AstraOne. Pairing expires after 30 minutes. Switching tabs, reloading, stopping screen sharing or changing display scope ends the session. If you move or resize the browser window, disconnect and pair again.

## How it works

The extension requests `activeTab` and `scripting` when you choose the page. It runs a bundled script in an isolated world and authenticates to AstraOne on the local loopback interface. The pairing code stays outside the page. The script receives only bounded requests to inspect, find a named control or apply the prepared action. The extension returns counts, status and window bounds. AstraOne keeps its normal approval policy and checks the window and display again. The extension rechecks the document, control, hit target and state before acting. If the result cannot be verified, check the page yourself before repeating the command.

Pairing is separate from screen sharing. If you share that display, the page can be visible in frames sent to your selected provider.
