#!/usr/bin/env bash
# Temporary: the screens before the phone has answered.
set -uo pipefail
device=vivoactive5
(apt-get update && apt-get install -y imagemagick) >/tmp/apt.log 2>&1
SCREENSHOTS= bash build.sh || exit 1
export DISPLAY=:99
eval "$(sed -n '/^listening()/,/^}/p' build.sh)"
crop() { import -window root /tmp/s.png; convert /tmp/s.png -crop 660x960+0+0 +repage -resize 330x480 +dither -colors 12 -strip png8:build/shot$1.png; }
show() {
  mkdir -p /tmp/v$1; cp -r source resources manifest.xml demo.jungle /tmp/v$1/
  perl -0pi -e "s/onDemo\(\);\n\s+_demoClock = .*?true\);/$2/s" /tmp/v$1/source/PhoneLink.mc
  grep -A6 'function start' /tmp/v$1/source/PhoneLink.mc | tail -n 6
  monkeyc -f /tmp/v$1/demo.jungle -d $device -o /tmp/v$1/v$1.prg -y /tmp/key.der -w 2>&1 | tail -n 3
  start_simulator
  timeout 40 monkeydo /tmp/v$1/v$1.prg $device >/tmp/run$1.log 2>&1 </dev/null &
  sleep 14; crop $1
  echo "--- run $1"; tail -n 15 /tmp/run$1.log
}
plan() { echo "receive({ \\\"v\\\" => 2, \\\"day\\\" => 20261228, \\\"ack\\\" => 0, \\\"last\\\" => -1, \\\"ex\\\" => [[\\\"$1\\\", 0, 90, 90, 90, [[21, 0, \\\"22.5 kg × 12\\\", 0], [22, 0, \\\"22.5 kg × 12\\\", 0]]]] });"; }
rest="receive({ \\\"v\\\" => 1, \\\"at\\\" => Time.now().value() - 5, \\\"ms\\\" => 0, \\\"name\\\" => \\\"\\\", \\\"done\\\" => \\\"\\\", \\\"rest\\\" => 1, \\\"steps\\\" => [[120, 0, 1, \\\"Rest\\\"]] });"
show 1 "$(plan "Incline Dumbbell Bench Press")"
show 2 "$(plan "Incline Dumbbell Bench Press") $rest"
show 3 "$(plan "Dumbbell Overhead Triceps Extension")"
show 4 "$(plan "Dumbbell Overhead Triceps Extension") $rest"
show 5 "$(plan "Single-Arm Dumbbell Row") $rest"
exit 0
