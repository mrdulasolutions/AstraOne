# Building AstraOne

## Development

Use a Mac with macOS 13 or later, Xcode Command Line Tools, Node.js 22.12+ and npm. Apple silicon is the tested target. Use Node 24 to match CI.

```sh
xcode-select -p
node --version
npm ci
npm run check
npm start
```

The prestart hook compiles `native/access.mm` into `src/main/access.node`. If Node headers cannot be found, set `NODE_HEADERS` to the directory containing `node_api.h`. The generated file stays out of Git. After changing Node versions or architectures, reinstall dependencies with `npm ci`.

[Testing guide](DEVELOPER.md#test-matrix) · [First launch](docs/wiki/Getting-Started.md)

## Choose a build

| Goal | Command | Result |
| --- | --- | --- |
| Work on the app | `npm start` | Electron development session |
| Inspect an unsigned app | `npm run pack -- --mac --arm64 --config.mac.identity=null --publish never` | Unpacked app under `dist/mac-arm64/` |
| Refresh local signed installation | `npm run install:local` | Signed copy in `/Applications/AstraOne.app` for this Mac |
| Rebuild icons | `npm run icons` | App, menu bar and packaged icon assets |

Keep Apple notarization credentials out of the environment during development. The optional `build/notarize.cjs` hook can submit a build when all three Apple variables are present. Local installation explicitly unsets them.

## Preview the installer

The [Finder background](brand/README.md#installer-artwork) is checked in at two resolutions. After changing the landscape, lettering or icon positions, run `npm run art:installer` on macOS. The arrow follows the item coordinates in `build.dmg` in `package.json`. Finder draws the actual app, Applications shortcut and labels.

Build a local unsigned preview on Apple silicon in a separate output folder.

```sh
node build/access.cjs
env -u APPLE_ID -u APPLE_APP_SPECIFIC_PASSWORD -u APPLE_TEAM_ID \
  npm run dist:unsigned -- --mac dmg --arm64 --publish never \
  --config.directories.output=dist/install-preview/local
open dist/install-preview/local/*.dmg
```

Compare the mounted window with the [installer screenshot](docs/installer.png). Check both labels and the arrow at normal size. Eject the volume when finished. Keep your signed copy in Applications.

To refresh the [app screenshots](docs/screenshots.md), run `mkdir -p dist/shots` and `ASTRA_PREVIEW="$PWD/dist/shots" npm run test:desktop`. Review the test captures before copying selected images into `docs/`. The Finder screenshot is captured separately.

## Stable local installation

Quit AstraOne first. Choose a Developer ID Application identity from `security find-identity -v -p codesigning`. If more than one appears, set `ASTRA_SIGN_IDENTITY` to the chosen certificate fingerprint. Keep the same identity on later builds.

```sh
npm run install:local
codesign --verify --deep --strict --verbose=2 /Applications/AstraOne.app
open /Applications/AstraOne.app
```

The local installer stages the app, verifies its signature and checks the existing app against the same designated requirement before replacement. It skips notarization. The bundle ID remains `com.mrdulasolutions.astra-dock` for continuity. The development Electron host and installed app can have different privacy grants.

## Packaging internals

`package.json` declares the build targets, native unpack rules and permission descriptions. The main app uses the entitlements in `build/entitlements.mac.plist` for JIT, network client access, microphone input and Apple events. `scripts/sign-app.cjs` selects entitlements per file and verifies microphone and Automation in the signed parent. Helper processes keep Electron’s defaults.

The app includes `LICENSE.txt`, `NOTICE` and `NOTICE.md` in its resources. Speech models download separately after consent.

## Distribution maintainers

Run `npm run dist:signed` from a clean Git checkout with npm 11. Set `ASTRA_SIGN_IDENTITY` to the Developer ID Application fingerprint and `ASTRA_NOTARY_PROFILE` to a validated local `xcrun notarytool store-credentials` profile. Alternatively, supply `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID` privately. Never put credentials in a tracked file or build log.

The script builds the current commit in a new `dist/release-v<version>.<id>/` directory. It installs locked dependencies separately for each CPU, checks native libraries, signs and notarizes the apps and disk images, staples the tickets and checks Gatekeeper. Publish only the files in `assets/` after both builds pass. The parent directory records the commit in `commit.txt`.

Use **AstraOne v1.0.0** for the title, **v1.0.0** for the tag and the full version and CPU in filenames such as `AstraOne-1.0.0-arm64.dmg` and `AstraOne-1.0.0-x64.dmg`.

The default architecture list is `arm64 x64`. Use `ASTRA_ARCHES` to select one and `ASTRA_SKIP_ZIPS=1` to omit ZIPs. An architecture target alone does not establish tested support. Check native bindings, first-run grants and Stop on each target before distribution. GitHub publication and tagging are separate maintainer decisions.

Run `node scripts/check-mac-architecture.cjs /path/to/AstraOne.app arm64` or use `x64` to audit a packaged app without executing it. The signed build checks the required modules and each Mach-O file, including nested helpers. Use a matching Mac for runtime checks. An Intel test launch under Rosetta on an Apple silicon Mac can trigger a macOS 28 warning for AstraOne. CI runs the module checks on separate native runners.

### In-app updates

The updater compares the installed version with the latest published stable GitHub release. An Intel process running through Rosetta selects the Apple silicon feed. For same-version replacement, use the native DMG. For automatic installation, include the signed, notarized app ZIPs in the release. Keep the default names such as `AstraOne-1.2.3-arm64-mac.zip` and `AstraOne-1.2.3-x64-mac.zip` (Intel) for tag `v1.2.3`. The matching asset must have a GitHub SHA-256 digest and size. A DMG alone supports manual download.

The installed app must be Developer ID signed. [Electron’s macOS updater](https://www.electronjs.org/docs/latest/api/auto-updater) uses Squirrel.Mac to stage the update and check signing continuity. Test an upgrade on a disposable signed installation before distribution. Development runs allow manual version checks only.
