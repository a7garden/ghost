#!/bin/bash
# Produces the exact same sandboxed CEF helper for local checks and releases.
set -euo pipefail
cd "$(dirname "$0")/../../.."
[[ $(uname -sm) == 'Darwin arm64' ]] || { echo 'Ghost Chromium requires Apple Silicon' >&2; exit 1; }
base="$PWD/dist/cef-check"
work=${1:?staging directory required}
identity=${2:--}
mkdir -p "$base" "$work/sdk" "$work/Frameworks"
archive="$base/cef.tar.xz"
if [[ ! -f $archive ]]; then
  curl --fail --location --proto '=https' 'https://cef-builds.spotifycdn.com/cef_binary_156.0.35%2Bgee5e2fa%2Bchromium-156.0.8078.149_macosarm64_minimal.tar.xz' -o "$archive.part"
  mv "$archive.part" "$archive"
fi
printf '0e5581353f2afa0dcc514a11e64a69e3b168da04d5e85d92b8c820b69847d6fd  %s\n' "$archive" | shasum -a 256 -c -
sdk="$work/sdk"
tar -xJf "$archive" -C "$sdk" --strip-components 1
framework="$work/Frameworks/Chromium Embedded Framework.framework"
mv "$sdk/Release/Chromium Embedded Framework.framework" "$framework"
cp "$sdk/LICENSE.txt" "$framework/Resources/CEF-LICENSE.txt"
cp "$sdk/CREDITS.html" "$framework/Resources/CEF-CREDITS.html"
helper="$work/Frameworks/Ghost Helper.app"
mkdir -p "$helper/Contents/MacOS" "$helper/Contents/Resources"
cp "$sdk/LICENSE.txt" "$helper/Contents/Resources/CEF-LICENSE.txt"
cat > "$helper/Contents/Info.plist" <<'PLIST'
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Ghost Helper</string>
<key>CFBundleExecutable</key><string>Ghost Helper</string>
<key>CFBundleIdentifier</key><string>dev.projectoxi.ghost.helper</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSUIElement</key><true/>
</dict></plist>
PLIST
clang++ -std=c++20 -mmacosx-version-min=13.0 -DCEF_API_VERSION=15600 -I"$sdk" -framework Cocoa apps/ghost-desktop/src-tauri/cef/panel.mm -DHELPER "$sdk/libcef_dll/wrapper/cef_scoped_sandbox_context_mac.mm" -o "$helper/Contents/MacOS/Ghost Helper"
opts=(--force --sign "$identity")
if [[ $identity != - ]]; then opts+=(--timestamp --options runtime); fi
for lib in "$framework"/Libraries/*.dylib; do codesign "${opts[@]}" "$lib"; done
codesign "${opts[@]}" "$framework"
codesign "${opts[@]}" --entitlements apps/ghost-desktop/src-tauri/cef/helper.plist "$helper"
