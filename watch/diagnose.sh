#!/usr/bin/env bash
# Temporary: finds out why the simulator doesn't answer. Not part of the build.
set -uo pipefail
device=vivoactive5
mkdir -p build /tmp/plain/source
(apt-get update && apt-get install -y imagemagick x11-utils) >/dev/null 2>&1
openssl genrsa 4096 2>/dev/null | openssl pkcs8 -topk8 -inform PEM -outform DER -out /tmp/key.der -nocrypt

# The smallest app with a test.
sed -e 's/entry="FreeFitApp"/entry="PlainApp"/' -e 's/type="watch-app"/type="watch-app"/' manifest.xml >/tmp/plain/manifest.xml
cp -r resources /tmp/plain/resources
printf 'project.manifest = manifest.xml\n' >/tmp/plain/monkey.jungle
cat >/tmp/plain/source/Plain.mc <<'MC'
import Toybox.Application;
import Toybox.Lang;
import Toybox.Test;
import Toybox.WatchUi;
class PlainApp extends Application.AppBase {
    function initialize() { AppBase.initialize(); }
    function getInitialView() as [Views] or [Views, InputDelegates] { return [new WatchUi.View()]; }
}
(:test)
function plain(logger as Test.Logger) as Boolean { return true; }
MC
monkeyc -f /tmp/plain/monkey.jungle -d $device -o /tmp/plain.prg -y /tmp/key.der -t -w 2>&1 | tail -n 3
monkeyc -f monkey.jungle -d $device -o /tmp/ours.prg -y /tmp/key.der -t -w 2>&1 | tail -n 1
monkeyc -f demo.jungle -d $device -o /tmp/demo.prg -y /tmp/key.der -w 2>&1 | tail -n 1

echo "--- monkeydo"; cat "$(readlink -f "$(command -v monkeydo)")" | tail -n 40
echo "--- image"; env | grep -v PATH | cut -c1-120; ls / ; cat /tester.sh /scripts/tester.sh 2>/dev/null | tail -n 60

run() { # name, display, prg, extra arguments
  local name=$1 display=$2 prg=$3; shift 3
  export DISPLAY=:$display
  Xvfb "$DISPLAY" -screen 0 1280x1024x24 >/dev/null 2>&1 &
  local x=$!
  sleep 1
  simulator >/tmp/$name.sim 2>&1 &
  local sim=$!
  sleep 8
  monkeydo "$prg" $device "$@" >/tmp/$name.log 2>&1 </dev/null &
  sleep 30
  echo "=== $name"
  tail -n 15 /tmp/$name.log
  echo "- simulator"; tail -n 5 /tmp/$name.sim
  echo "- windows"; xwininfo -root -tree 2>&1 | grep '"' | head -n 20
  echo "- threads"; for t in /proc/$sim/task/*; do echo "$(cat "$t/comm") $(cat "$t/wchan" 2>/dev/null)"; done | sort | uniq -c
  import -window root /tmp/$name.png
  pkill -P $sim; kill $sim $x; pkill java
  sleep 3
}
run plain 91 /tmp/plain.prg -t
run ours 92 /tmp/ours.prg -t
run demo 93 /tmp/demo.prg
for name in plain ours demo; do
  convert /tmp/$name.png -trim -resize 420x420 -colors 12 -depth 4 -strip png8:build/$name.png
done
cp /tmp/*.log build/ 2>/dev/null
exit 0
