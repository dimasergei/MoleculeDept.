#!/usr/bin/env bash
# Render all three registered front views. One identical original supplies
# the home page and both storefront product templates.
set -euo pipefail
cd "$(dirname "$0")"
export PURE_STUDIO_OUT="${PURE_STUDIO_OUT:-$PWD/renders}"
export CYCLES_THREADS="${CYCLES_THREADS:-3}"
mkdir -p ../series/assets ../../nextzy-app/public/packshots
for pair in mist:spray jar:jar caps:bottle; do
  model=${pair%:*}
  file=${pair#*:}.webp
  target="../../nextzy-app/public/packshots/$file"
  "${BLENDER:-blender}" -b --factory-startup --threads "$CYCLES_THREADS" --python-exit-code 1 \
    --python pack-glass.py -- 1600 14 "$model"
  magick "$PURE_STUDIO_OUT/front/$model.png" -strip -quality 94 -define webp:method=6 -define webp:alpha-quality=100 "$target"
  if [[ "$model" != mist ]]; then cp "$target" "../series/assets/$file"; fi
  magick identify -format '%f %wx%h %b\n' "$target"
done
