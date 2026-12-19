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

## Social preview

![AstraOne social preview](social-preview.jpg)

GitHub uses [social-preview.jpg](social-preview.jpg) as the repository sharing image. Run `npx electron build/social.cjs` on macOS to render the 1280 × 640 JPEG using the app tile, system typography and [landscape](VoiceLandscape.jpg). Upload the rendered JPEG in [repository settings](https://github.com/mrdulasolutions/AstraOne/settings) after changing it.

<details>
<summary>Landscape prompt used with built-in ImageGen</summary>

A premium widescreen art background for a macOS voice control app. Landscape 2:1 ratio, full bleed, no text, no icons, no logos, no interface, no border. Deep inky midnight navy sky. Reserve the entire left half and the middle of the right half as calm dark negative space for a design team to place text and an app icon later. Across the very bottom fifth of the image, elegant overlapping silhouettes of the misty Blue Ridge Mountains at blue hour. Indigo mountains catch subtle lavender dawn light, receding over dozens of ridges toward the right. A breathtaking single flowing luminous ribbon made of many silky fine parallel filaments of electric blue, periwinkle, ultraviolet and cyan sweeps from the bottom left edge (very low, barely visible on the left side), across the foreground of the mountains, rising in an expressive smooth audio waveform on the right, then flying up off the right edge. A few tiny twinkling stars and distant glowing particles. In the RIGHT half only, atmospheric blue twilight glow behind where the icon will go. Near black navy on left, especially behind the future text. A restrained, beautifully art directed, high contrast long exposure landscape with the craft of a flagship operating system wallpaper. No floating objects, no round shapes, no sun, no moon, no lettering, no logos, no typography, no brand marks, no visible devices or people.

</details>
