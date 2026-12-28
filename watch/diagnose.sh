#!/usr/bin/env bash
# Temporary: shows the watch app's screens, and the simulator's error box. Not part of the build.
set -uo pipefail
device=vivoactive5
bash build.sh || exit 1
(apt-get update && apt-get install -y imagemagick x11-utils xdotool) >/dev/null 2>&1
monkeyc -f demo.jungle -d $device -o /tmp/demo.prg -y /tmp/key.der -w 2>&1 | tail -n 1
monkeyc -f monkey.jungle -d $device -o /tmp/live.prg -y /tmp/key.der -w 2>&1 | tail -n 1
start() { # display, prg
  export DISPLAY=:$1
  Xvfb "$DISPLAY" -screen 0 1280x1024x24 >/dev/null 2>&1 &
  sleep 1
  simulator >/dev/null 2>&1 &
  sim=$!
  sleep 8
  monkeydo "$2" $device >/tmp/$1.log 2>&1 </dev/null &
}
start 93 /tmp/demo.prg
sleep 9
for i in 1 2 3 4; do
  import -window root /tmp/s$i.png
  convert /tmp/s$i.png -crop 400x400+94+262 +repage -resize 300x300 +dither -colors 16 -strip png8:build/shot$i.png
  sleep 11.7
done
cat /tmp/93.log
kill $sim; pkill java; sleep 4
start 94 /tmp/live.prg
sleep 20
xwininfo -root -tree | grep '"'
xdotool search --name Error windowraise
sleep 1
import -window root /tmp/e.png
convert /tmp/e.png -crop 660x140+0+280 +repage +dither -colors 6 -strip png8:build/shot5.png
cat /tmp/94.log
ls -l build
exit 0
