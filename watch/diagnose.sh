#!/usr/bin/env bash
# Temporary: shows the watch app's screens, and presses its buttons. Not part of the build.
set -uo pipefail
(apt-get update && apt-get install -y imagemagick xdotool) >/tmp/apt.log 2>&1 &
wait
SCREENSHOTS=1 bash build.sh || exit 1
export DISPLAY=:99
shot() { import -window root "build/screen-$1.png"; }
click() { xdotool mousemove "$1" "$2" mousedown 1; sleep 0.15; xdotool mouseup 1; sleep 1.2; }
click 508 368; shot 7
sleep 1; click 504 545; shot 8
xdotool mousemove 294 560 mousedown 1; for y in 530 490 450 410 380; do xdotool mousemove 294 $y; sleep 0.03; done; xdotool mouseup 1; sleep 1.2; shot 9
click 508 368; shot 10
for i in $(seq 10); do convert build/screen-$i.png -crop 400x400+94+262 +repage -resize 300x300 +dither -colors 16 -strip png8:build/shot$i.png; done
convert build/screen-7.png -trim -resize 300x480 +dither -colors 12 -strip png8:build/shot11.png
ls -l build
exit 0
