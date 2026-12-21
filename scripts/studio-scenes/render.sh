#!/usr/bin/env bash
# Run the original Cycles scenes. Keep the intermediate PNGs out of the site build.
set -euo pipefail
cd "$(dirname "$0")"

if (( $# == 0 )); then
  set -- glass blucu stack glp1 jar caps mist carton case pen
fi

# Preflight the whole selection before spending time rendering it.
for scene in "$@"; do
  case "$scene" in
    glass|blucu|stack|glp1|jar|caps|mist|carton|case|pen) ;;
    *)
      echo "Unknown scene $scene. Choose glass, blucu, stack, glp1, jar, caps, mist, carton, case or pen." >&2
      exit 2 ;;
  esac
done

run_blender() {
  local threads="${CYCLES_THREADS:-$1}" source="$2"
  shift 2
  CYCLES_THREADS="$threads" "${BLENDER:-blender}" --background --factory-startup \
    --threads "$threads" --python-exit-code 1 --python "$source" -- "$@"
}

for scene in "$@"; do
  case "$scene" in
    glass)
      run_blender 2 pure_glass.py 2048 12 both glass
      run_blender 2 pure_glass.py 1024 4 depth glass ;;
    blucu)
      run_blender 4 pure_glass.py 2048 8 both blucu
      run_blender 2 pure_glass.py 1024 4 depth blucu ;;
    stack|glp1)
      run_blender 4 pure_glass.py 2048 8 both "$scene"
      run_blender 4 pure_glass.py 1024 4 depth "$scene" ;;
    jar|caps|mist)
      run_blender 3 forms.py 2048 12 "$scene-a" "$scene-b" "$scene-z" ;;
    carton)
      run_blender 2 pure_carton.py carton 100 22
      run_blender 2 pure_carton.py carton 100 1 z ;;
    case)
      run_blender 2 case.py 2048 8 0 1 -1 ;;
    pen)
      run_blender 3 pen.py 2048 22 a b cutout z ;;
  esac
done
