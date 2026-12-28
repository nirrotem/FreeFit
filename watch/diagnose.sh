#!/usr/bin/env bash
# Temporary: starts the real build in the simulator, with and without something remembered.
set -uo pipefail
device=vivoactive5
(apt-get update && apt-get install -y imagemagick xdotool) >/tmp/apt.log 2>&1
SCREENSHOTS= bash build.sh || exit 1
export DISPLAY=:99
eval "$(sed -n '/^listening()/,/^}/p' build.sh)"
crop() { import -window root /tmp/s.png; convert /tmp/s.png -crop 660x960+0+0 +repage -resize 330x480 +dither -colors 12 -strip png8:build/shot$1.png; }
names() { for w in $(xdotool search --onlyvisible --name . 2>/dev/null); do echo "$1: $w $(xdotool getwindowname "$w")"; done; }
mkdir -p /tmp/a /tmp/b /tmp/c
monkeyc -f demo.jungle -d $device -o /tmp/a/ff.prg -y /tmp/key.der -w 2>&1 | tail -n 3
monkeyc -f monkey.jungle -d $device -o /tmp/b/ff.prg -y /tmp/key.der -w 2>&1 | tail -n 3
cp /tmp/b/ff.prg /tmp/c/fresh.prg
{
start_simulator
timeout 100 monkeydo /tmp/a/ff.prg $device >/tmp/run1.log 2>&1 </dev/null &
sleep 20; crop 1
xdotool mousemove 508 368 mousedown 1; sleep 0.15; xdotool mouseup 1; sleep 2; crop 2
timeout 60 monkeydo /tmp/b/ff.prg $device >/tmp/run2.log 2>&1 </dev/null &
sleep 14; crop 3; names live
xdotool key Return; sleep 3; crop 4; names after
find / -xdev -newer /tmp/a/ff.prg \( -iname 'ff*' -o -iname 'fresh*' \) -not -path '/proc/*' 2>/dev/null
start_simulator
timeout 60 monkeydo /tmp/c/fresh.prg $device >/tmp/run3.log 2>&1 </dev/null &
sleep 16; crop 5
xdotool key Return; sleep 3; crop 6
} 2>&1
for i in 1 2 3; do echo "--- run $i"; tail -n 15 /tmp/run$i.log; done
exit 0
