#!/bin/bash
# Build 12x10s Ken Burns segments from stills, concat to 120s master + upload copy.
set -e
STILLS="$HOME/workspace/all-rack/test-clips/ai-gen/stills"
SEG="$HOME/workspace/all-rack/test-clips/ai-gen/segments"
OUT="$HOME/workspace/all-rack/test-clips"
mkdir -p "$SEG"
cd "$STILLS"

i=0
for n in 01 02 03 04 05 06 07 08 09 10 11 12; do
  i=$((i+1))
  if [ $((i % 2)) -eq 1 ]; then Z="1+0.0004*on"; else Z="1.12-0.0004*on"; fi
  ffmpeg -y -v error -loop 1 -i "s${n}.jpg" \
    -vf "scale=3840:2160:force_original_aspect_ratio=increase,crop=3840:2160,zoompan=z='${Z}':d=300:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=1920x1080:fps=30" \
    -t 10 -c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p -an "$SEG/seg${n}.mp4"
  echo "seg${n} done"
done

: > "$SEG/list.txt"
for n in 01 02 03 04 05 06 07 08 09 10 11 12; do
  echo "file '$SEG/seg${n}.mp4'" >> "$SEG/list.txt"
done

ffmpeg -y -v error -f concat -safe 0 -i "$SEG/list.txt" \
  -c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p -an \
  "$OUT/allrack-ai-generated-gym-2min.mp4"
echo "master done"

ffmpeg -y -v error -i "$OUT/allrack-ai-generated-gym-2min.mp4" \
  -c:v libx264 -preset medium -crf 22 -pix_fmt yuv420p -an \
  "$OUT/allrack-ai-generated-gym-2min-upload.mp4"
echo "upload copy done"

ffprobe -v error -show_entries format=duration,size -show_entries stream=codec_type,codec_name,width,height,avg_frame_rate -of default=noprint_wrappers=1 "$OUT/allrack-ai-generated-gym-2min.mp4"
ffprobe -v error -show_entries format=duration,size -show_entries stream=codec_type,codec_name,width,height,avg_frame_rate -of default=noprint_wrappers=1 "$OUT/allrack-ai-generated-gym-2min-upload.mp4"
echo "BUILD COMPLETE"
