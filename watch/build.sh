#!/usr/bin/env bash
# Builds and tests the watch app, inside the image that holds Garmin's SDK and device files:
#   docker run --rm --entrypoint bash -v "$PWD/watch:/app" -w /app ghcr.io/matco/connectiq-tester:v2.11.0 build.sh
# Leaves build/FreeFit.prg (the app) and, with SCREENSHOTS=1, build/screen-*.png (the simulator).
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

# The simulator listens for monkeydo on port 1234. Looked up rather than tried, because it only
# serves one caller.
listening() { grep -qi ':04D2 00000000:0000 0A' /proc/net/tcp /proc/net/tcp6 2>/dev/null; }
start_simulator() {
  pkill -x simulator 2>/dev/null || true
  simulator >build/simulator.log 2>&1 &
  for _ in $(seq 30); do
    listening && break
    sleep 1
  done
  sleep 3
}

# monkeydo's exit code says nothing about the tests; what it prints does. Now and then it can't
# get through to a simulator that has only just started, and prints nothing at all.
for try in 1 2 3; do
  start_simulator
  timeout 40 monkeydo build/test.prg "$device" -t >build/test.log 2>&1 || true
  [ -s build/test.log ] && break
  echo "No answer from the simulator (try $try)"
done
cat build/test.log
if ! grep -q '^PASSED' build/test.log; then
  echo "--- simulator:"
  cat build/simulator.log
  ps aux | tail -n 15
  cat /proc/net/tcp
  exit 1
fi

if [ "${SCREENSHOTS:-}" = 1 ]; then
  (apt-get update && apt-get install -y imagemagick) >/dev/null 2>&1 || exit 0
  start_simulator
  timeout 70 monkeydo build/demo.prg "$device" >/dev/null 2>&1 &
  sleep 9
  for i in 1 2 3 4; do
    import -window root "build/screen-$i.png" || true
    sleep 12
  done
fi
rm -f build/test.prg build/demo.prg
