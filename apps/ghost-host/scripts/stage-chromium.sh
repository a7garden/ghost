#!/bin/bash
set -euo pipefail
# Pinned Apple Silicon build; preserve the upstream Developer ID and notarization.
version=159.0.8154.58-1.1
sha=2b9fe177ead9e60b6ec03caba0f656c739a957139799e27668ec9aaaac60a117
work=$(mktemp -d)
mounted=false
cleanup() {
  if $mounted; then hdiutil detach "$work/volume" || return 1; fi
  rm -rf "$work"
}
trap cleanup EXIT
mkdir -p dist/vendor "$work/volume"
dmg="dist/vendor/chromium-$version.dmg"
if [[ ! -f $dmg ]]; then
  curl -fsSL --retry 3 "https://github.com/ungoogled-software/ungoogled-chromium-macos/releases/download/$version/ungoogled-chromium_${version}_arm64-macos.dmg" -o "$work/download"
  mv "$work/download" "$dmg"
fi
echo "$sha  $dmg" | shasum -a 256 -c -
hdiutil attach -readonly -nobrowse -mountpoint "$work/volume" "$dmg"
mounted=true
ditto --norsrc "$work/volume/Chromium.app" "$work/Chromium.app"
codesign --verify --deep --strict -R='anchor apple generic and certificate leaf[subject.OU] = "B9A88FL5XJ" and identifier "io.ungoogled-software.ungoogled-chromium"' "$work/Chromium.app"
spctl --assess --type execute "$work/Chromium.app"
ditto -c -k --keepParent "$work/Chromium.app" "$1/chromium.zip"
