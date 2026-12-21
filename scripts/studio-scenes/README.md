# Pure studio scenes

These scripts build the package close-ups in Blender from geometry, materials and studio lights. Each scene produces two lighting passes with the same camera and a linear depth map. The storefront uses the exported WebPs in [images/studio](../../images/studio). Blender runs locally and is independent of the site build.

## Local tools

- Blender 4.3.2 with Cycles CPU rendering and the bundled Python modules. Set `BLENDER` to the executable path if `blender` is outside your PATH. Set `CYCLES_THREADS` to change the per-scene CPU limit.
- Bash and ImageMagick 7 with WebP support for export.
- A C++17 compiler with OpenMP for the gift guide and Journal cover exports.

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
| `pen` | Pearl-white pen with an optical cap, fluted crown, oval button and recessed dial | [pen.py](pen.py) |
| `case` | Clear ten-slot organizer | [case.py](case.py) |

The carton and pen use the same three icon paths as [orbit.js](../collection/orbit.js), which also defines the interactive package shapes. The white pen follows the supplied product reference. Only the black three-bar mark appears on its barrel. The transparent cap occupies the first 17% of the pen from the top, and the icon sits 61% down. Check those proportions in both the model and the still whenever either changes. The geometry illustrates the product and does not specify manufacturing dimensions.

## Front views and editorial art

These renders have separate entry points from the macro scenes.

- Run `bash scripts/studio-scenes/pack-glass.sh` from the repository root to render [pack-glass.py](pack-glass.py) and export the transparent frosted spray, bottle and jar to `nextzy-app/public/packshots/`. The script also copies the bottle and jar into `scripts/series/assets/` for the homepage. Product names and amounts come from vector overlays. Check their alignment after changing the body or camera.
- The opening comment in [gifts.py](gifts.py) contains the render and export commands for the 1800 × 1450 gift box. Run the commands from this directory. The resolver uses a temporary copy of [issue-resolve.cpp](issue-resolve.cpp) sized for the gift guide. The output is `images/studio/gifts.webp` at the project root.
- The twelve Journal covers use [issues.py](issues.py) and [issues-export.sh](issues-export.sh). Follow the commands at the top of the scene file to create 1600 × 1200 images under `images/editorial/`.

## Check the exports

Each selector maps to `-a.webp` and `-b.webp` at 2048 × 1320 and `-z.webp` at 1024 × 660 or 2048 × 1320. Bright depth values indicate nearby surfaces. Preserve the raw grayscale values and registration across all three passes. When a camera or mesh changes, rebuild the complete set and check the highlights and focus at both desktop and phone sizes.

The pen also produces a transparent `pen-cutout.webp` at 1400 × 1400 for catalog views. Inspect it against light and dark backgrounds. Check the clear cap rim, the flutes visible through the cap, the seam around the button, the icon and the zero in the dial window.
