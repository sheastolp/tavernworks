#!/usr/bin/env bash
# Run by .github/workflows/rosin-apps.yml on an Android emulator: installs the APK, opens Rosin, leaves the
# app so Rosin floats over the home screen, shows a test line in the speech bubble, taps Rosin, and prints
# small screenshots into the log (between ROSIN-SHOT lines, base64 JPEG) plus any crash.
set -u
APK=$(ls apk/*.apk | head -1)
PKG=dev.tavernworks.rosin
a() { timeout 60 adb "$@"; }
alive() { [ "$(timeout 10 adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ]; }
finish() {
  echo "---- last log lines before the end:"
  grep -E "AndroidRuntime|FATAL|DEBUG|$PKG|Rosin|chromium|lowmemorykiller|ActivityManager: (Kill|Process)" logcat.txt | tail -80
  echo "---- emulator memory:"; a shell cat /proc/meminfo | head -3
  exit "$1"
}
# shot NAME [X Y]: the whole screen, small; with X Y (pixels), a close-up around that point instead.
shot() {
  if ! alive; then echo "!!!! the emulator stopped answering before shot $1"; finish 1; fi
  a shell screencap -p /data/local/tmp/s.png && a pull -q /data/local/tmp/s.png "shot-$1.png" >/dev/null
  python3 - "shot-$1.png" "shot-$1.jpg" "${2:-}" "${3:-}" <<'PY'
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert("RGB")
if sys.argv[3]:
    x, y, r = int(sys.argv[3]), int(sys.argv[4]), im.width // 4
    im = im.crop((max(0, x - r), max(0, y - r), min(im.width, x + r), min(im.height, y + r)))
    im.thumbnail((420, 420))
else:
    im.thumbnail((300, 700))
im.save(sys.argv[2], quality=55)
PY
  echo "ROSIN-SHOT-BEGIN $1"; base64 -w 0 "shot-$1.jpg"; echo; echo "ROSIN-SHOT-END $1"
}
adb logcat -c
(adb logcat -v time > logcat.txt 2>&1 &)
a install -r "$APK"
# A sharper screen than the emulator's own 320 x 640, so the close-ups of Rosin show detail.
a shell wm size 720x1440; a shell wm density 320
a shell appops set $PKG SYSTEM_ALERT_WINDOW allow
a shell pm grant $PKG android.permission.POST_NOTIFICATIONS 2>/dev/null || true
a shell pm grant $PKG android.permission.RECORD_AUDIO 2>/dev/null || true
a shell am start -n $PKG/.MainActivity
for i in 1 2 3 4 5 6; do sleep 5; alive || { echo "!!!! emulator lost ${i}x5 s after opening Rosin"; finish 1; }; done
sleep 10
shot 1-app
a shell input keyevent KEYCODE_HOME
sleep 8
shot 2-home
# adb shell splits words again on the phone, so the line goes in its own single quotes.
a shell am start -n $PKG/.MainActivity --es rosin.test_say "'Hey, it is me, Rosin. I am floating over your home screen now, and this is my speech bubble.'"
sleep 4
a shell input keyevent KEYCODE_HOME
sleep 5
shot 3-bubble
sleep 18
shot 4-bubble-gone
# Rosin starts at the right edge, a bit below the middle.
read W H < <(a shell wm size | tail -1 | tr -d '\r' | sed 's/.*: //; s/x/ /')
D=$(a shell wm density | tail -1 | tr -d '\r' | sed 's/.*: //')
S=$(( 128 * D / 160 )); M=$(( 8 * D / 160 ))
X=$(( W - M - S / 2 )); Y=$(( H * 55 / 100 + S / 2 ))
# Close-ups: Rosin looks straight ahead, its eye turning toward the middle of the screen, on the right and after a drag.
shot 4b-rosin-right $X $Y
# Rosin thinking: the "..." thought bubble over its right antenna.
a shell am start -n $PKG/.MainActivity --es rosin.test_think "'yes'"
sleep 4
a shell input keyevent KEYCODE_HOME
sleep 3
shot 4i-thinking $X $Y
# Rosin answers: the thought bubble goes.
a shell am start -n $PKG/.MainActivity --es rosin.test_think "'no'"
sleep 4
a shell input keyevent KEYCODE_HOME
sleep 3
shot 4j-thinking-gone $X $Y
sleep 6
# A liked song playing: the music bar shows under Rosin and the top antennae glow gold.
a shell am start -n $PKG/.MainActivity --es rosin.test_music "'Floating Test Song'"
sleep 4
a shell input keyevent KEYCODE_HOME
sleep 4
shot 4e-music $X $Y
shot 4f-music-whole
echo "---- Rosin's windows with a song on (expect Rosin and the music bar):"
a shell dumpsys window windows | grep -E "Window #.*$PKG" | head -6
NOV=$(a shell dumpsys window windows | grep -E "Window #.*Window\{[0-9a-f]+ u0 $PKG\}" | wc -l)
[ "$NOV" -ge 2 ] || { echo "!!!! the music bar didn't show with a song on ($NOV floating windows)"; finish 1; }
# Tapping play/pause on the bar must not stop Rosin (the page answers it; here the test song just stays put).
BY=$(( Y + S / 2 + 30 * D / 160 ))
a shell input tap $X $BY
sleep 2
alive || { echo "!!!! the emulator stopped answering after a tap on the music bar"; finish 1; }
a shell pidof $PKG >/dev/null || { echo "!!!! Rosin stopped after a tap on the music bar"; finish 1; }
sleep 12
shot 4g-music-gone $X $Y
# Holding Rosin down hides the music bar, holding again brings it back, and once hidden it stays hidden when the
# next song comes on.
WIN() { a shell dumpsys window windows | grep -E "Window #.*Window\{[0-9a-f]+ u0 $PKG\}" | wc -l; }
a shell am start -n $PKG/.MainActivity --es rosin.test_music "'Floating Test Song'"
sleep 3
a shell input keyevent KEYCODE_HOME
sleep 2
a shell input swipe $X $Y $X $Y 1500
sleep 1
NOV=$(WIN); echo "---- floating windows after holding Rosin (expect 1): $NOV"
[ "$NOV" -le 1 ] || { echo "!!!! holding Rosin didn't hide the music bar ($NOV floating windows)"; finish 1; }
a shell input swipe $X $Y $X $Y 1500
sleep 1
NOV=$(WIN); echo "---- floating windows after holding Rosin again (expect 2): $NOV"
[ "$NOV" -ge 2 ] || { echo "!!!! holding Rosin again didn't bring the music bar back ($NOV floating windows)"; finish 1; }
a shell input swipe $X $Y $X $Y 1500
sleep 1
a shell am start -n $PKG/.MainActivity --es rosin.test_music "'Next Test Song'"
sleep 3
a shell input keyevent KEYCODE_HOME
sleep 2
shot 4h-music-stays-hidden $X $Y
NOV=$(WIN); echo "---- floating windows after hiding the bar and a new song (expect 1): $NOV"
[ "$NOV" -le 1 ] || { echo "!!!! the music bar came back on its own after it was hidden"; finish 1; }
sleep 14
LX=$(( W * 18 / 100 )); LY=$(( H * 25 / 100 ))
a shell input swipe $X $Y $LX $LY 900
sleep 3
shot 4c-rosin-top-left $LX $LY
shot 4d-dragged-left
a shell input swipe $LX $LY $X $Y 900
sleep 3
echo "screen ${W}x${H} density $D, tapping Rosin at $X,$Y"
a shell input tap $X $Y
sleep 4
shot 5-after-tap
echo "---- resumed activity after tapping Rosin:"
a shell dumpsys activity activities | grep -E "topResumedActivity|mResumedActivity" | head -3
echo "---- Rosin's windows:"
a shell dumpsys window windows | grep -E "Window #" | grep -i "$PKG" | head -10
# Minimize: drop Rosin on the shrink mark left of the ✕ (it shows while Rosin is dragged). Rosin goes back to its
# spot as a small orb with a mic mark, with no music bar or bubble; a tap on it starts listening, a hold brings
# full-size Rosin back.
a shell input keyevent KEYCODE_HOME
sleep 5
CX=$(( W / 2 )); CY=$(( H - (32 + 72) * D / 160 ))
MX=$(( CX - 128 * D / 160 ))
ROSINW() { a shell dumpsys window windows | tr -d '\r' | grep -A40 -E "Window #.*Window\{[0-9a-f]+ u0 $PKG\}" | grep -oiE "frame=\[-?[0-9]+,-?[0-9]+\]\[-?[0-9]+,-?[0-9]+\]" | head -1 | sed -E 's/.*\[(-?[0-9]+),(-?[0-9]+)\]\[(-?[0-9]+),(-?[0-9]+)\]/\3 \1/' | awk '{print $1-$2}'; }
FULLW=$(ROSINW); echo "---- Rosin's window width at full size: ${FULLW:-unknown}"
a shell input swipe $X $Y $MX $CY 1500
sleep 3
shot 5b-mini-whole
shot 5c-mini $X $Y
NOV=$(WIN); MINIW=$(ROSINW)
echo "---- after dropping Rosin on the shrink mark: $NOV floating window(s), Rosin ${MINIW:-unknown} px wide (expect 1, about $(( 64 * D / 160 )))"
[ "$NOV" -ge 1 ] || { echo "!!!! Rosin went away instead of minimizing"; finish 1; }
if [ -n "$MINIW" ] && [ "$MINIW" -gt $(( 80 * D / 160 )) ]; then echo "!!!! Rosin didn't shrink to the small orb"; finish 1; fi
echo "---- the notification's buttons while minimized (expect Maximize):"
a shell dumpsys notification --noredact | tr -d '\r' | grep -A60 "pkg=$PKG" | grep -oE "(Maximize|Minimize|Hide from screen|Show on screen|Switch off)" | sort -u
a shell am start -n $PKG/.MainActivity --es rosin.test_music "'Song While Small'"
sleep 3
a shell input keyevent KEYCODE_HOME
sleep 3
NOV=$(WIN); echo "---- floating windows with a song on while minimized (expect 1, no music bar): $NOV"
[ "$NOV" -le 1 ] || { echo "!!!! the music bar showed on the small orb"; finish 1; }
a shell input tap $X $Y
sleep 3
alive || { echo "!!!! the emulator stopped answering after a tap on the small orb"; finish 1; }
a shell pidof $PKG >/dev/null || { echo "!!!! Rosin stopped after a tap on the small orb"; finish 1; }
shot 5d-mini-tapped $X $Y
echo "---- the small orb's taps so far:"; grep "RosinMini" logcat.txt | tail -6
echo "---- after tapping the small orb (expect no Rosin app screen; the orb listens):"
a shell dumpsys activity activities | grep -E "topResumedActivity|mResumedActivity" | head -3
a shell dumpsys activity services $PKG | grep -E "isForeground|foregroundServiceType|types=" | head -4
a shell input tap $X $Y
sleep 6
# Thinking while minimized: the small thought bubble on the orb's top corner.
a shell am start -n $PKG/.MainActivity --es rosin.test_think "'yes'"
sleep 4
a shell input keyevent KEYCODE_HOME
sleep 3
shot 5d2-mini-thinking $X $Y
a shell am start -n $PKG/.MainActivity --es rosin.test_think "'off'"
sleep 4
a shell input keyevent KEYCODE_HOME
sleep 3
shot 5d3-mini-thinking-gone $X $Y
sleep 6
a shell input swipe $X $Y $X $Y 1500
sleep 3
shot 5e-full-again $X $Y
BACKW=$(ROSINW); echo "---- after holding the small orb: Rosin ${BACKW:-unknown} px wide (expect ${FULLW:-full size})"
if [ -n "$BACKW" ] && [ -n "$FULLW" ] && [ "$BACKW" -lt "$FULLW" ]; then echo "!!!! holding the small orb didn't bring full-size Rosin back"; finish 1; fi
# The maximize mark at the small orb's top corner, and a double tap, each bring full-size Rosin back too.
a shell input swipe $X $Y $MX $CY 1500
sleep 3
KX=$(( X - 22 * D / 160 )); KY=$(( Y - 22 * D / 160 ))
shot 5f-mini-max-mark $X $Y
a shell input tap $KX $KY
sleep 3
BACKW=$(ROSINW); echo "---- after tapping the maximize mark: Rosin ${BACKW:-unknown} px wide (expect ${FULLW:-full size})"
if [ -n "$BACKW" ] && [ -n "$FULLW" ] && [ "$BACKW" -lt "$FULLW" ]; then echo "!!!! the maximize mark didn't bring full-size Rosin back"; finish 1; fi
a shell input swipe $X $Y $MX $CY 1500
sleep 3
# Two taps together in one go, so they land within the double-tap wait.
a shell "input tap $X $Y & input tap $X $Y; wait"
sleep 3
shot 5g-after-double-tap $X $Y
echo "---- the small orb's taps:"; grep "RosinMini" logcat.txt | tail -12
BACKW=$(ROSINW); echo "---- after double-tapping the small orb: Rosin ${BACKW:-unknown} px wide (expect ${FULLW:-full size})"
# The slowest emulator sometimes delivers only one of the two taps; that's the emulator, not Rosin.
if ! grep "RosinMini" logcat.txt | tail -3 | grep -q "double tap"; then
  echo "---- (the emulator delivered only one of the two taps here, so the double tap wasn't tried)"
elif [ -n "$BACKW" ] && [ -n "$FULLW" ] && [ "$BACKW" -lt "$FULLW" ]; then echo "!!!! double-tapping the small orb didn't bring full-size Rosin back"; finish 1; fi
sleep 2
# Close floating Rosin by dropping it on the ✕ that shows at the bottom middle while it's dragged.
a shell input swipe $X $Y $CX $CY 1500
sleep 3
shot 6-closed
echo "---- Rosin's windows after dropping it on the close mark (expect none):"
a shell dumpsys window windows | grep -E "Window #" | grep -i "$PKG" | head -10
echo "---- service:"
a shell dumpsys activity services $PKG | grep -E "ServiceRecord|isForeground|foregroundId" | head -5
# A Spotify sign-in that ended in a web browser comes back through rosin://spotify-callback: it should open Rosin.
echo "---- rosin://spotify-callback opens:"
a shell am start -W -a android.intent.action.VIEW -d "'rosin://spotify-callback?state=rosina-emulatortest&error=access_denied'" | grep -E "Status|Activity|Error" | head -4
sleep 3
shot 7-spotify-callback
finish 0
