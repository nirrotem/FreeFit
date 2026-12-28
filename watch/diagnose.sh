#!/usr/bin/env bash
# Temporary: shows the watch app's screens, and the simulator's error box. Not part of the build.
set -uo pipefail
device=vivoactive5
bash build.sh || exit 1
pkill -x simulator; pkill java
for i in 1 2 3 4; do
  convert build/screen-$i.png -crop 400x400+94+262 +repage -resize 300x300 +dither -colors 16 -strip png8:build/shot$i.png
done
(apt-get install -y x11-utils xdotool) >/dev/null 2>&1
monkeyc -f monkey.jungle -d $device -o /tmp/live.prg -y /tmp/key.der -w 2>&1 | tail -n 1
export DISPLAY=:94
Xvfb "$DISPLAY" -screen 0 1280x1024x24 >/dev/null 2>&1 &
sleep 2
simulator >/tmp/sim.log 2>&1 &
sleep 10
monkeydo /tmp/live.prg $device >/tmp/94.log 2>&1 </dev/null &
sleep 25
xwininfo -root -tree | grep '"'
xdotool search --name Error windowraise
sleep 1
import -window root /tmp/e.png
convert /tmp/e.png -crop 660x140+0+280 +repage +dither -colors 6 -strip png8:build/shot5.png
cat /tmp/sim.log /tmp/94.log
ls -l build
exit 0
