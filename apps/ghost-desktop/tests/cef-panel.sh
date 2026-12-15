#!/bin/bash
# Isolated macOS arm64 integration test. No personal browser profile or production Host.
set -euo pipefail
cd "$(dirname "$0")/../../.."
[[ $(uname -sm) == 'Darwin arm64' ]]
base="$PWD/dist/cef-check"
src="$PWD/apps/ghost-desktop/src-tauri"
mkdir -p "$base"
archive="$base/cef.tar.xz"
if [[ ! -f $archive ]]; then
  curl --fail --location --proto '=https' 'https://cef-builds.spotifycdn.com/cef_binary_156.0.35%2Bgee5e2fa%2Bchromium-156.0.8078.149_macosarm64_minimal.tar.xz' -o "$archive.part"
  mv "$archive.part" "$archive"
fi
printf '0e5581353f2afa0dcc514a11e64a69e3b168da04d5e85d92b8c820b69847d6fd  %s\n' "$archive" | shasum -a 256 -c -
run=$(mktemp -d "$base/run.XXXXXXXX")
cleanup() {
  if [[ -n ${host:-} ]]; then kill "$host" 2>/dev/null || true; wait "$host" || true; fi
  rm -rf -- "$run"
}
trap cleanup EXIT
sdk="$run/sdk"
mkdir "$sdk"
tar -xJf "$archive" -C "$sdk" --strip-components 1
(cd apps/ghost-ui && bun run build)
GHOST_CEF_TEST_SDK="$sdk" cargo build --offline --manifest-path "$src/Cargo.toml"
app="$run/Probe.app"
fw="$app/Contents/Frameworks"
mkdir -p "$fw"
cp -cR "$sdk"/Release/*.framework "$fw/"
for name in 'Probe' 'Probe Helper'; do
  contents="$app/Contents"
  if [[ $name != Probe ]]; then contents="$fw/$name.app/Contents"; fi
  mkdir -p "$contents/MacOS" "$contents/Resources"
  printf '<plist version="1.0"><dict><key>CFBundleName</key><string>%s</string><key>CFBundleExecutable</key><string>%s</string><key>CFBundleIdentifier</key><string>dev.local.ghost.%s</string><key>CFBundlePackageType</key><string>APPL</string><key>LSUIElement</key><true/></dict></plist>' "$name" "$name" "${name// /}" >"$contents/Info.plist"
  if [[ $name == Probe ]]; then
    cp "$src/target/debug/ghost-desktop" "$contents/MacOS/$name"
  else
    clang++ -std=c++20 -DCEF_API_VERSION=15600 -I"$sdk" -framework Cocoa "$src/cef/probe.mm" -DHELPER "$sdk/libcef_dll/wrapper/cef_scoped_sandbox_context_mac.mm" -o "$contents/MacOS/$name"
  fi
done
# Ad hoc, local-only test bundle. Never use this for the release signing path.
codesign --force --sign - --deep "$app"
mkdir "$run/root"
bun -e 'await Bun.write(process.argv[1]+"/console.json",JSON.stringify({root:process.argv[1]+"/root"}))' "$run"
GHOST_ROOT="$run/root" GHOST_HOST=127.0.0.1 GHOST_PORT=0 GHOST_UI_DIR="$PWD/apps/ghost-ui/dist" bun apps/ghost-host/src/main.ts serve >"$run/host.log" 2>&1 &
host=$!
for n in {1..100}; do [[ -f $run/root/host.json ]] && break; sleep 0.1; done
[[ -f $run/root/host.json ]]
bun apps/ghost-desktop/tests/cef-panel.ts "$run"
