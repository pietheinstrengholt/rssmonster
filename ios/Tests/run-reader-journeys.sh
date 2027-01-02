#!/bin/bash
# Run from a shell configured for the disposable test DB and local API.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${PHONE_UDID:?Set PHONE_UDID to a disposable iPhone simulator}"
: "${PAD_UDID:?Set PAD_UDID to a disposable iPad simulator}"
export NODE_ENV=test
run=$(date +%s)
out=$(mktemp -d "${TMPDIR:-/tmp}/rssmonster-journey.XXXXXXXX")
echo "Run $run with results in $out"
xcodebuild -scheme RSSMonster -derivedDataPath "$out/build" \
  -destination "platform=iOS Simulator,id=$PHONE_UDID" build-for-testing > "$out/build.log"
files=("$out"/build/Build/Products/RSSMonster*.xctestrun)
file=${files[0]}
plutil -replace RSSMonsterUITests.EnvironmentVariables.RSS_READER_RUN -string "$run" "$file"
plutil -replace RSSMonsterUITests.EnvironmentVariables.RSS_TEST_PORT -string "${RSS_TEST_PORT:-18762}" "$file"
run_device() {
  local name=$1 device=$2
  shift 2
  xcodebuild test-without-building -xctestrun "$file" \
    -destination "platform=iOS Simulator,id=$device" -parallel-testing-enabled NO \
    "$@" \
    -resultBundlePath "$out/$name.xcresult" > "$out/$name.log" 2>&1 || {
      tail -20 "$out/$name.log"
      return 1
    }
  xcrun xcresulttool export attachments --path "$out/$name.xcresult" --output-path "$out/$name"
}
run_pair() {
  local prefix=$1 phone pad status=0
  shift
  run_device "${prefix}phone" "$PHONE_UDID" "$@" &
  phone=$!
  run_device "${prefix}pad" "$PAD_UDID" "$@" &
  pad=$!
  wait "$phone" || status=1
  wait "$pad" || status=1
  return "$status"
}
suite=RSSMonsterUITests/ReaderJourneyTests
if [[ ${1:-} == --management ]]; then
  node Tests/managementLibrary.mjs "$run"
  run_pair "" -only-testing:"$suite/testManagement"
  node Tests/managementLibrary.mjs "$run" verify
  swiftc RSSMonster/API.swift RSSMonster/IntelligentReading.swift RSSMonster/ManagementAPI.swift \
    Tests/ManagementChecks.swift -o "$out/checks"
  node Tests/managementLibrary.mjs "${run}1" checks
  "$out/checks" "${run}1"
  exit 0
fi
if [[ ${1:-} == --discovery ]]; then
  node Tests/discoveryLibrary.mjs "$run"
  plutil -replace RSSMonsterUITests.EnvironmentVariables.RSS_DISCOVERY_TEST -string 1 "$file"
  run_pair "" -only-testing:"$suite/testDiscovery"
  node Tests/discoveryLibrary.mjs "$run" verify
  swiftc RSSMonster/API.swift RSSMonster/IntelligentReading.swift RSSMonster/DiscoveryAPI.swift \
    Tests/DiscoveryChecks.swift -o "$out/checks"
  "$out/checks" "$run"
  exit 0
fi
node Tests/readerLibrary.mjs "$run"
if [[ ${1:-} == --scroll-undo ]]; then
  plutil -replace RSSMonsterUITests.EnvironmentVariables.RSS_SCROLL_TEST -string 1 "$file"
  run_pair "" -only-testing:"$suite/testScrollUndo"
  node Tests/readerLibrary.mjs "$run" undo
  exit 0
fi
if [[ ${1:-} == --offline ]]; then
  plutil -replace RSSMonsterUITests.EnvironmentVariables.RSS_OFFLINE_TEST -string 1 "$file"
  run_pair "" -only-testing:"$suite/testOfflineSync"
  node Tests/readerLibrary.mjs "$run" offline
  exit 0
fi
if [[ ${1:-} == --notifications ]]; then
  plutil -replace RSSMonsterUITests.EnvironmentVariables.RSS_NOTIFICATION_TEST -string 1 "$file"
  deliver() {
    local name=$1 device=$2
    for ((i=0; i<120; i++)); do
      if grep -q "Added attachment named 'UnreadBadge'" "$out/$name.log" 2>/dev/null; then
        echo '{"aps":{"alert":{"title":"RSSMonster","body":"RSSMonster test delivery"},"badge":206}}' |
          xcrun simctl push "$device" org.rssmonster.RSSMonster -
        return
      fi
      sleep 1
    done
    return 1
  }
  deliver phone "$PHONE_UDID" &
  senderPhone=$!
  deliver pad "$PAD_UDID" &
  senderPad=$!
  trap 'kill "$senderPhone" "$senderPad" 2>/dev/null || true' EXIT
  run_pair "" -only-testing:"$suite/testNotifications"
  wait "$senderPhone"
  wait "$senderPad"
  trap - EXIT
  exit 0
fi
run_pair "" -only-testing:"$suite/testReading" -only-testing:"$suite/testSubscriptions"
node Tests/readerLibrary.mjs "$run" verify
run_pair search- -only-testing:"$suite/testAccessibleSearch" -only-testing:"$suite/testFeedHeading"
if [[ "${RSS_CRAWL_TEST_FEEDS:-0}" == 1 ]]; then
  node Tests/readerLibrary.mjs "$run" crawl
  plutil -replace RSSMonsterUITests.EnvironmentVariables.RSS_READER_PUBLISHERS -string 1 "$file"
  run_pair publisher- -only-testing:"$suite/testPublisherReading"
fi
