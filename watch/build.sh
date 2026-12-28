#!/usr/bin/env bash
# Builds and tests the watch app, inside the image that holds Garmin's SDK and device files:
#   docker run --rm --entrypoint bash -v "$PWD/watch:/app" -w /app ghcr.io/matco/connectiq-tester:v2.11.0 build.sh
# Leaves build/FreeFit.prg (the app) and, when it can, build/screen-*.png (the simulator).
set -euo pipefail

device=vivoactive5
mkdir -p build
rm -f build/*

# Any key will do for an app that is copied to the watch rather than sold in the store.
openssl genrsa -out /tmp/key.pem 4096 2>/dev/null
openssl pkcs8 -topk8 -inform PEM -outform DER -in /tmp/key.pem -out /tmp/key.der -nocrypt

monkeyc -f monkey.jungle -d "$device" -o build/FreeFit.prg -y /tmp/key.der -r -w
monkeyc -f monkey.jungle -d "$device" -o build/test.prg -y /tmp/key.der -t -w
monkeyc -f demo.jungle -d "$device" -o build/demo.prg -y /tmp/key.der -w

export DISPLAY=:99
Xvfb "$DISPLAY" -screen 0 1280x1024x24 >/dev/null 2>&1 &
sleep 1
simulator >/dev/null 2>&1 &
sleep 5

# monkeydo's exit code says nothing about the tests; its last line does.
timeout 120 monkeydo build/test.prg "$device" -t | tee build/test.log || true
grep -q '^PASSED' build/test.log

if [ "${SCREENSHOTS:-}" = 1 ]; then
  (apt-get update && apt-get install -y imagemagick) >/dev/null 2>&1 || exit 0
  timeout 60 monkeydo build/demo.prg "$device" >/dev/null 2>&1 &
  sleep 9
  for i in 1 2 3 4; do
    import -window root "build/screen-$i.png" || true
    sleep 12
  done
fi
rm -f build/test.prg build/demo.prg
