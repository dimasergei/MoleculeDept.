#!/usr/bin/env bash
# Render PNG masters with issues.py, then run this script. Requires
# ImageMagick 7 with WebP support and a C++17 compiler with OpenMP.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p ../../images/editorial
src="${PURE_STUDIO_OUT:-$PWD/renders}/issues"
tmp=$(mktemp -d)
trap 'rm -f "$tmp/resolve" "$tmp/cover.webp"; rmdir "$tmp"' EXIT
"${CXX:-g++}" -std=c++17 -O3 -ffast-math -fopenmp issue-resolve.cpp -o "$tmp/resolve"
if [[ $# == 0 ]]; then
  set -- silver barcode transit serial blue cells parcel chart vials layers prism amber
fi
for file in "$@"; do
  case "$file" in
    barcode|serial|transit) strength=.78;;
    silver|blue|chart) strength=1.14;;
    parcel|cells|vials|layers|prism|amber) strength=1;;
    *) echo "Unknown cover $file" >&2; exit 1;;
  esac
  if [[ $(magick identify -format '%wx%h' "$src/$file.png") != 1600x1200 ]]; then
    echo "Expected a 1600 x 1200 master for $file" >&2
    exit 1
  fi
  target="../../images/editorial/$file.webp"
  magick "$src/$file.png" -alpha off -depth 8 rgb:- | OMP_NUM_THREADS=2 "$tmp/resolve" "$strength" | \
    magick -size 1600x1200 -depth 8 rgb:- -strip -quality 94 -define webp:method=5 "$tmp/cover.webp"
  mv "$tmp/cover.webp" "$target"
  magick identify -format '%f %wx%h %b\n' "$target"
done
