#!/usr/bin/env bash
# Temporary: runs the app with its storage on, closes and reopens it, and starts the real build.
set -uo pipefail
device=vivoactive5
(apt-get update && apt-get install -y imagemagick xdotool) >/tmp/apt.log 2>&1
SCREENSHOTS= bash build.sh || exit 1
export DISPLAY=:99
crop() { import -window root /tmp/s$1.png; convert /tmp/s$1.png -crop 400x400+94+262 +repage -resize 300x300 +dither -colors 16 -strip png8:build/shot$1.png; }
click() { xdotool mousemove "$1" "$2" mousedown 1; sleep 0.15; xdotool mouseup 1; sleep 1.2; }
launch() { monkeydo "$1" $device >/tmp/run$2.log 2>&1 </dev/null & }
# The demo, but with the real storage.
cp -r /app /tmp/kept
awk '/\(:demo\)/{skip=1; next} /\(:live\)/{next} skip{ if(/^    }/){skip=0}; next} {print}' <(sed -n '/^module Store/,$p' source/Session.mc) >/tmp/store.mc
sed '/^module Store/,$d' source/Session.mc >/tmp/kept/source/Session.mc; cat /tmp/store.mc >>/tmp/kept/source/Session.mc
tail -n 32 /tmp/kept/source/Session.mc
monkeyc -f /tmp/kept/demo.jungle -d $device -o /tmp/kept.prg -y /tmp/key.der -w 2>&1 | tail -n 4
monkeyc -f monkey.jungle -d $device -o /tmp/live.prg -y /tmp/key.der -w 2>&1 | tail -n 2
pkill -x simulator; pkill java; sleep 2
simulator >/tmp/sim.log 2>&1 &
sleep 9
launch /tmp/kept.prg 1
sleep 8; crop 1
click 508 368; crop 2
sleep 3
pkill java; sleep 1
launch /tmp/kept.prg 2
sleep 9; crop 3
click 508 368; crop 4
pkill java; sleep 1
launch /tmp/live.prg 3
sleep 9
for i in 1 2 3; do xdotool search --name Error windowactivate key Return 2>/dev/null; xdotool key Return; sleep 1; done
crop 5
convert /tmp/s5.png -crop 660x960+0+0 +repage -resize 330x480 +dither -colors 12 -strip png8:build/shot6.png
echo "--- output of the three runs"; tail -n 12 /tmp/run1.log; echo ==; tail -n 12 /tmp/run2.log; echo ==; tail -n 12 /tmp/run3.log
exit 0
