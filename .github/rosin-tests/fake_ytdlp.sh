#!/bin/sh
# A stand-in yt-dlp for the clip tests: makes a test video as long as the section asked for, at -o.
[ "$1" = "--version" ] && { echo 2026.11.01; exit 0; }
out=""; sec=""; url=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift;;
    --download-sections) sec="$2"; shift;;
    -f|--ffmpeg-location) shift;;
    -*) ;;
    *) url="$1";;
  esac; shift
done
echo "$url $sec" >> "${YTDLP_LOG:-/tmp/fake-ytdlp.log}"
len=4
case "$sec" in \*[0-9]*-[0-9]*) a=${sec#\*}; b=${a#*-}; a=${a%-*}; len=$((b - a));; esac
[ -n "$SHORT_FLAG" ] && [ -f "$SHORT_FLAG" ] && len=3
exec ffmpeg -loglevel error -y -f lavfi -i testsrc=size=640x360:rate=30 -f lavfi -i sine=frequency=440 -t "$len" -c:v libx264 -preset ultrafast -c:a aac -shortest "$out"
