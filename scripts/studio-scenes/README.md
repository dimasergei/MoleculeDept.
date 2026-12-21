# Pure studio scenes

These scripts build the package close-ups in Blender from geometry, materials and studio lights. Each scene produces two lighting passes with the same camera and a linear depth map. The storefront uses the exported WebPs in [images/studio](../../images/studio). Blender runs locally and is independent of the site build.

## Local tools

- Blender 4.3.2 with Cycles CPU rendering and the bundled Python modules. Set `BLENDER` to the executable path if `blender` is outside your PATH. Set `CYCLES_THREADS` to change the per-scene CPU limit.
- Bash and ImageMagick 7 with WebP support for export.

## Rebuild

Run both commands from the repository root.

```sh
bash scripts/studio-scenes/render.sh
bash scripts/studio-scenes/export.sh
```

The PNGs stay in `scripts/studio-scenes/renders/`. Set `PURE_STUDIO_OUT` to the same absolute directory for both commands to move the intermediates. The export updates the corresponding WebPs when their PNGs are newer.

To iterate on just the HydraVeil jar, use a clean output directory or keep the remaining PNGs unchanged.

```sh
bash scripts/studio-scenes/render.sh jar
PARTIAL=1 bash scripts/studio-scenes/export.sh
```

## Scene selection

| Selector | Subject | Source |
| --- | --- | --- |
| `glass`, `blucu`, `stack`, `glp1` | Vial, copper collection, CoreStack and GLP-1 | [pure_glass.py](pure_glass.py) |
| `jar`, `caps`, `mist` | HydraVeil, BioCaps and NeuroMist | [forms.py](forms.py) |
| `carton` | Embossed icon on the Shop carton | [pure_carton.py](pure_carton.py) |
| `pen` | Black pen with a recessed window and silver dial | [pen.py](pen.py) |
| `case` | Clear ten-slot organizer | [case.py](case.py) |

The carton and pen use the same three icon paths as [orbit.js](../collection/orbit.js), which also defines the interactive package shapes. Keep the silhouette and branding aligned when changing either version. The pen proportions follow the storefront hand photograph. They are illustrative.

## Check the exports

Each selector maps to `-a.webp` and `-b.webp` at 2048 × 1320 and `-z.webp` at 1024 × 660 or 2048 × 1320. Bright depth values indicate nearby surfaces. Preserve the raw grayscale values and registration across all three passes. When a camera or mesh changes, rebuild the complete set and check the highlights and focus at both desktop and phone sizes.

The pen also produces a transparent `pen-cutout.webp` at 1400 × 1400 for catalog views. Inspect it against light and dark backgrounds, checking the cap contour, window, icon and diamond pattern on the dial.
