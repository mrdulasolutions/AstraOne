# AstraOne identity

![App tile, navigation mark, menu bar and pointer variants](Preview.png)

The arrow forms an A around a four-point star. The macOS template leaves more space around the star at small sizes. The cursor uses a contrasting edge so it stays visible over light and dark windows.

| Asset | Source |
| --- | --- |
| App tile | [Master artwork](AstraOne.png) |
| Interface | [Vector mark](../src/renderer/assets/brand/mark.svg) |
| Menu bar | [Template](../src/renderer/assets/brand/template.svg) |
| Action cursor | [Pointer](../src/renderer/assets/brand/pointer.svg) |

The tile uses generated artwork. The interface, menu bar and pointer are separate vector drawings. Run `npm run icons` on macOS to regenerate packaged icons. Provider logos have their own [attribution](../NOTICE.md).

## Installer artwork

[BlueRidge.png](BlueRidge.png) is the landscape generated with built-in ImageGen. [The renderer](../build/installer.cjs) adds the AstraOne mark, instructions and dotted trail. Run `npm run art:installer` on macOS to rebuild [build/installer.png](../build/installer.png) and [build/installer@2x.png](../build/installer@2x.png). [See the mounted DMG in Finder](../docs/installer.png).

<details>
<summary>ImageGen prompt</summary>

Create a premium digital landscape illustration as a full-bleed 3:2 landscape wallpaper for AstraOne's macOS installer. Pure art only. No text, no lettering, no logos, no user interface, no boxes, no icons, no arrows. A magical, quiet view from high above the misty Blue Ridge Mountains into an indigo-to-lavender sunrise. Elegant contemporary editorial illustration, soft gradients, delicate grain, and layered atmospheric depth. Top 30 percent is deep saturated midnight indigo fading into violet with a few crisp pinprick stars, a couple of beautiful little four-point starlights near the edges, and one very fine curved shooting star streak off to the upper right. Keep top center dark and uncluttered for later white type. The middle third all the way across is wide open luminous pale periwinkle and blush peach sky fading into a milky white sea of light-filled mist, especially around 55–68% down the canvas. Make this band quiet and very light across the entire width, with absolutely no focal object, for later dark icon labels. In the lower 26% reveal a spectacular receding series of soft blue, lilac and violet mountain ridges framing a misty valley and pale golden horizon, atmospheric silhouettes deepening in contrast toward the lower corners, a few tiny sharply rendered dark fir trees along the frontmost indigo slopes at the extreme edges. The very bottom is deep blue. Poetic, spacious, beautifully art directed. No people, moon or sun disc, architecture, or watermarks.

</details>
