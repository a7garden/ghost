#!/bin/bash
# Signed smoke check. Never launch the installed app or use its Host/profile.
set -euo pipefail
cd "$(dirname "$0")/../../.."
app="$PWD/apps/ghost-desktop/src-tauri/target/release/bundle/macos/Ghost.app"
codesign --verify --strict --deep "$app"
[[ -x "$app/Contents/Frameworks/Ghost Helper.app/Contents/MacOS/Ghost Helper" ]]
mkdir -p dist/cef-check
run=$(mktemp -d "$PWD/dist/cef-check/run.XXXXXXXX")
cleanup() {
  if [[ -n ${host:-} ]]; then kill "$host" 2>/dev/null || true; wait "$host" || true; fi
  rm -rf -- "$run"
}
trap cleanup EXIT
mkdir "$run/root"
bun -e 'const dir=process.argv[1]; const executable=process.env.GHOST_TEST_AGENT_BROWSER;if(!executable)throw Error("Set GHOST_TEST_AGENT_BROWSER to the bundled agent-browser");await Bun.write(dir+"/console.json",JSON.stringify({root:dir+"/root"}));await Bun.write(dir+"/root/config.json",JSON.stringify({browser:{executable}}))' "$run"
GHOST_ROOT="$run/root" GHOST_HOST=127.0.0.1 GHOST_PORT=0 GHOST_UI_DIR="$PWD/apps/ghost-ui/dist" bun apps/ghost-host/src/main.ts serve >"$run/host.log" 2>&1 &
host=$!
for n in {1..150}; do [[ -f $run/root/host.json ]] && break; sleep 0.1; done
[[ -f $run/root/host.json ]]
bun apps/ghost-desktop/tests/cef-panel.ts "$run" "$host" "$app/Contents/MacOS/ghost-desktop"
