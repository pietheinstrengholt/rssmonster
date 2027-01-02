#!/bin/bash
# The fixture is stateful. Run one fresh simulator per job.
set -euo pipefail
cd "$(dirname "$0")/.."
family=${1:?Expected iPhone or iPad}
case "$family" in iPhone|iPad) ;; *) exit 2 ;; esac
out=$(mktemp -d "${TMPDIR:-/tmp}/rssmonster-ios.XXXXXXXX")
echo "Results in $out"
xcodebuild -version
# Pick a device type paired with an installed iOS runtime on this runner.
pair=$(xcrun simctl list devices available -j | node --input-type=module -e '
  import {readFileSync} from "node:fs"; const devices = JSON.parse(readFileSync(0)).devices;
  for (const runtime of Object.keys(devices).filter(k => k.includes(".iOS-"))
    .sort((a,b) => b.localeCompare(a, "en", {numeric:true}))) {
    const model = devices[runtime].find(d => d.deviceTypeIdentifier?.includes("." + process.argv[1]));
    if (model) { console.log(model.deviceTypeIdentifier, runtime); process.exit(0); }
  }
  throw Error("No matching iOS Simulator runtime");
' "$family")
read -r model runtime <<< "$pair"
device=$(xcrun simctl create "RSSMonster CI $family" "$model" "$runtime")
cleanup() {
  if [[ -n ${fixture:-} ]]; then kill "$fixture" 2>/dev/null || true; fi
  xcrun simctl delete "$device"
}
trap cleanup EXIT
node fixture.mjs &
fixture=$!
xcrun simctl boot "$device"
xcrun simctl bootstatus "$device" -b
kill -0 "$fixture"
xcodebuild test -scheme RSSMonster -destination "id=$device" \
  ONLY_ACTIVE_ARCH=YES -derivedDataPath "$out/build" -resultBundlePath "$out/Reader.xcresult" \
  -parallel-testing-enabled NO -only-testing:RSSMonsterUITests/BrowsingTests
