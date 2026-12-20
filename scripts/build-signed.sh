#!/usr/bin/env bash
# Build a release from the committed tree. Publication is a separate step.
set -euo pipefail
cd "$(dirname "$0")/.."

: "${ASTRA_SIGN_IDENTITY:?Set the Developer ID Application certificate SHA-1 fingerprint}"
if ! security find-identity -v -p codesigning | awk '/"Developer ID Application:/ {print $2}' | grep -Fxq "$ASTRA_SIGN_IDENTITY"; then
  echo "Developer ID Application identity unavailable" >&2
  exit 1
fi
if [[ -n "${ASTRA_NOTARY_PROFILE:-}" ]]; then
  credentials=(--keychain-profile "$ASTRA_NOTARY_PROFILE")
else
  credentials=(--apple-id "${APPLE_ID:?Set ASTRA_NOTARY_PROFILE or Apple credentials}"
    --password "${APPLE_APP_SPECIFIC_PASSWORD:?Missing app-specific password}"
    --team-id "${APPLE_TEAM_ID:?Missing team ID}")
fi
# Keep credentials away from dependency scripts and electron-builder's afterSign hook.
unset APPLE_ID APPLE_APP_SPECIFIC_PASSWORD APPLE_TEAM_ID
# npm 11 exports the global install-script list during npm run, but rejects
# it as a CLI override in a project install. Let npm read its normal config.
unset npm_config_allow_scripts
export CSC_IDENTITY_AUTO_DISCOVERY=false
xcrun notarytool history "${credentials[@]}" --output-format json >/dev/null

commit=$(git rev-parse HEAD)
git diff --quiet "$commit" -- || { echo "Commit tracked changes before building." >&2; exit 1; }
version=$(node -p "require('./package.json').version")
mkdir -p dist
out=$(mktemp -d "$PWD/dist/release-v$version.XXXXXXXX")
mkdir "$out/assets"
echo "Building $commit in $out"
echo "$commit" > "$out/commit.txt"

notarize() {
  local file="$1" submit="$1"
  if [[ "$file" == *.app ]]; then
    submit="dist/submission.zip"
    ditto -c -k --keepParent "$file" "$submit"
  fi
  xcrun notarytool submit "$submit" "${credentials[@]}" --wait
  xcrun stapler staple "$file"
  xcrun stapler validate "$file"
  if [[ "$submit" != "$file" ]]; then rm "$submit"; fi
}

build_arch() (
  local arch="$1" cpu app dmg base
  case "$arch" in
    arm64) cpu=arm64; app=dist/mac-arm64/AstraOne.app ;;
    x64) cpu=x86_64; app=dist/mac/AstraOne.app ;;
    *) echo "Unsupported architecture: $arch" >&2; exit 1 ;;
  esac
  mkdir "$out/$arch"
  git archive "$commit" | tar -x -C "$out/$arch"
  cd "$out/$arch"
  # npm installs the optional on-device speech library for one CPU per tree.
  ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci --cpu="$arch" --os=darwin --no-audit --no-fund
  local builder=(node_modules/.bin/electron-builder --publish never --config.mac.identity=null)
  "${builder[@]}" --dir --mac --"$arch"
  local unpacked="$app/Contents/Resources/app.asar.unpacked"
  for file in "$app/Contents/MacOS/AstraOne" "$unpacked/src/main/access.node" \
    "$unpacked/node_modules/@nut-tree-fork/libnut-darwin/build/Release/libnut.node" \
    "$unpacked/node_modules/@nut-tree-fork/node-mac-permissions/build/Release/permissions.node" \
    "$unpacked/node_modules/sherpa-onnx-darwin-$arch/"*.{node,dylib}; do
    lipo "$file" -verify_arch "$cpu"
  done
  node scripts/check-mac-architecture.cjs "$app" "$arch"
  # Use the exact certificate fingerprint even when multiple names match.
  node scripts/sign-app.cjs "$app" "$ASTRA_SIGN_IDENTITY"
  notarize "$app"
  codesign --verify --deep --strict "$app"
  spctl --assess --type execute -vv "$app"

  base="AstraOne-$version-$arch"
  dmg="dist/$base.dmg"
  "${builder[@]}" --mac dmg --"$arch" --prepackaged "$app"
  codesign --sign "$ASTRA_SIGN_IDENTITY" --timestamp "$dmg"
  notarize "$dmg"
  codesign --verify --strict "$dmg"
  hdiutil verify "$dmg"
  spctl --assess --type open --context context:primary-signature -vv "$dmg"
  mv "$dmg" "$out/assets/"
  if [[ "${ASTRA_SKIP_ZIPS:-}" != 1 ]]; then
    ditto -c -k --sequesterRsrc --keepParent "$app" "$out/assets/$base-mac.zip"
  fi
)

for arch in ${ASTRA_ARCHES:-arm64 x64}; do
  build_arch "$arch"
done
cd "$out/assets"
shasum -a 256 AstraOne-* > SHA256SUMS.txt
shasum -a 256 -c SHA256SUMS.txt
echo "Verified release assets in $PWD"
