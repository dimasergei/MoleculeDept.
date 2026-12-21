#!/usr/bin/env bash
# Bake the registered plates at their native resolution. Keep the depth linear.
set -euo pipefail
cd "$(dirname "$0")"
src=${PURE_STUDIO_OUT:-"$PWD/renders"}
out=../../images/studio
mkdir -p "$out"
encode() {
  local target="$out/$1.webp" source="$src/$2.png"
  if [[ ! -e "$source" && "${PARTIAL:-0}" == 1 ]]; then return; fi
  [[ -s "$source" ]] || { echo "Missing $source" >&2; exit 1; }
  if [[ "$target" -nt "$source" ]]; then return; fi
  magick "$source" -strip -define webp:method=6 -quality "$3" "$target"
  magick identify -format '%f %wx%h %b\n' "$target"
}
for name in jar caps mist; do
  for key in a b z; do encode "$name-$key" "forms/$name-$key" 94; done
done
for name in glass blucu stack glp1; do
  encode "$name-a" "glass/$name-2048-key" 94
  encode "$name-b" "glass/$name-2048-rim" 94
  encode "$name-z" "glass/$name-1024-depth" 94
done
encode carton-a carton/carton-a 93
encode carton-b carton/carton-b 93
encode carton-z carton/carton-depth 94
encode case-a case/case-2048-0 93
encode case-b case/case-2048-1 93
encode case-z case/case-depth 94
for pass in a b z cutout; do encode "pen-$pass" "pen/pen-$pass" 95; done
