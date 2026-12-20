#!/usr/bin/env bash
# Sign locally with the same Developer ID on each rebuild. Never submit to Apple for notarization.
set -euo pipefail
cd "$(dirname "$0")/.."
identity="${ASTRA_SIGN_IDENTITY:-$(security find-identity -v -p codesigning | awk '/"Developer ID Application:/ {print $2}')}"
if [[ ! "$identity" =~ ^[[:xdigit:]]{40}$ ]]; then
  echo "Select one Developer ID Application certificate with ASTRA_SIGN_IDENTITY (SHA-1)." >&2
  exit 1
fi
destination=/Applications/AstraOne.app
if pgrep -f "^$destination/Contents/MacOS/AstraOne( |$)" >/dev/null; then
  echo "Quit the installed AstraOne before updating." >&2
  exit 1
fi
stage="$(mktemp -d /Applications/.astra-install.XXXXXXXX)"
trap 'rm -rf "$stage"' EXIT
arch=arm64
folder=mac-arm64
# uname reports the translated process architecture under Rosetta.
if [[ "$(/usr/sbin/sysctl -n hw.optional.arm64 2>/dev/null || true)" != 1 && "$(uname -m)" == x86_64 ]]; then
  arch=x64
  folder=mac
fi
unset APPLE_ID APPLE_APP_SPECIFIC_PASSWORD APPLE_TEAM_ID
CSC_IDENTITY_AUTO_DISCOVERY=false node_modules/.bin/electron-builder --dir --mac --"$arch" \
  --config.mac.identity=null --config.directories.output="$stage"
bundle="$stage/$folder/AstraOne.app"
node scripts/check-mac-architecture.cjs "$bundle" "$arch"
node scripts/sign-app.cjs "$bundle" "$identity"
requirement="$(codesign -dr - "$bundle" 2>&1 | sed -n 's/^designated => //p')"
[[ "$requirement" == *"anchor apple generic"* && "$requirement" == *com.mrdulasolutions.astra-dock* ]]
if [[ -e "$destination" ]]; then
  codesign --verify --strict -R="$requirement" "$destination"
  backup="$(mktemp -d /Applications/.astra-previous.XXXXXXXX)"
  mv "$destination" "$backup/previous"
  if ! mv "$bundle" "$destination"; then
    mv "$backup/previous" "$destination"
    exit 1
  fi
  rm -rf "$backup"
else
  mv "$bundle" "$destination"
fi
echo "Installed $destination"
