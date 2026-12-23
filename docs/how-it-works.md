# From a surface to a texture pack

## Making a pack

1. Enable the companion renderer’s capture mode with `NDS_TEXTURE_DUMP` pointing to an empty, absolute, private directory. Visit the scene, then quit the emulator. Keep captures separate from the artwork you intend to distribute.
2. Run `./build/nds-pack catalog /absolute/path/to/captures`. This checks native dimensions and lists the keys. Use the captured layout to identify a surface. Identify which edges repeat and which areas must remain transparent.
3. Draw your replacement as a PNG. Scale both axes equally by 2, 4, 8, 16 or 32. Neither dimension may exceed 4096 pixels. Store the file in a tile directory under a simple name such as `checks.png`.
4. Create a plain text map. Each row has a tile filename, whitespace and the exact native filename. Lines starting with `#` are comments. Filenames can contain ASCII letters, numbers, periods, underscores and hyphens and must start with a letter or number. Use a lowercase `.png` suffix. Copy the full key, including the dimensions and extension.

This row uses one of the [demo](../examples/demo.py) keys. Substitute the complete key from your catalog. A tile may be listed several times for different keys, and each key must be unique across all supplied maps.

```text
checks.png  16x8-88220872e8c8c97ddbe043b55f4638046913abdc15d9d85a684ec78e78d045ee.png
```

Save the map as `my.map` and place the replacement in `tiles/checks.png`. For this row a 4× tile is 64 × 32 pixels.

```sh
./build/nds-pack build out/my-pack tiles my.map
./build/nds-pack check out/my-pack
```

The builder validates all rows, decodes PNGs and copies only listed files. It rejects duplicate keys, invalid dimensions, paths outside the tile folder and existing output directories. The checker verifies filenames, dimensions and decodability. It cannot tell whether a drawing fits the intended surface. See the [loader limits and setup](command-line.md#use-your-own-artwork) before testing in the emulator.

## Why the filename stays the same

The renderer computes SHA-256 over the decoded native RGBA8 bytes in row order, including the colors selected by the palette. A key combines the original width, height and lowercase digest. The renderer looks for a PNG under this key before filtering. The artist can edit the replacement repeatedly without changing the key. Hashing a PNG file would also include compression and metadata and would produce a different value.

The lookup is per texture. Two objects with the same decoded pixels and dimensions get the same replacement. A single sheet may contain unrelated objects. A changed palette can require a second mapping. When a texture looks wrong, isolate a single key and check the framing, aspect ratio, wrap direction and alpha before adding more entries.

## Optional generator examples

The supplied [profiles](../profiles) fit Mario Circuit in the European version of Mario Kart DS. The ground and scenery generators draw a fixed set of materials from formulas and vector shapes. Screenshots of Mario Kart 8 Deluxe informed the palette and curb treatment. The generators do not load images from that game.

From the repository root after building the tools, generate the six ground tiles and try their map.

```sh
./build/nds-ground --out tiles
./build/nds-pack build out/ground tiles profiles/mc-ground.map
./build/nds-pack check out/ground
```

Open `tiles/road.png` and `tiles/lawn.png` to inspect the artwork. Use `--style classic` to compare against the default `deluxe` style. Ground scales are 4, 8, 16 (default) or 32. The six tiles cover lawn, sand, grassy bank, dirt, asphalt and a transition.

On macOS the CoreGraphics generator adds water, stone, shingles, fir trees and a grass edge at 16×. Build all eleven replacements by passing both maps.

```sh
./build/nds-scenery --out tiles
./build/nds-pack build out/combined tiles profiles/mc-ground.map profiles/mc-scenery.map
./build/nds-pack check out/combined
```

Generators refuse to replace existing tiles unless you specify `--force`. Use `--help` on any command for its options.

## One road tile

Open [ground.cpp](../src/ground.cpp) and find `course`. The road occupies a 128 × 16 grid of native texels. With the default 16× scale the output is 2048 × 256 pixels. Each output pixel samples the center of a small region of that original grid.

1. `render` converts pixel coordinates into native texels. It passes `(i + 0.5) / scale` and `(j + 0.5) / scale` to a material function. The curb stays at the same place on the mesh when you change resolution.
2. `field` interpolates a repeatable pattern of grid values. Several overlapping frequencies give the asphalt both broad patches and individual flecks. Each octave wraps on a power-of-two grid.
3. `course` uses the distance to the closer road edge. In Deluxe, three bands of subtle wear, alternating curb paint, thin joints and two rows of checks share this coordinate. The wear and shadows are color changes in the texture. They add no geometry.
4. `render` checks matching boundary samples on axes marked for tiling, converts the result to RGBA8 and writes a PNG through libpng. The long edges of the road repeat along its length. A transition tile is intentionally different at its two ends.

To experiment, change the red curb color in `course`, rebuild, and generate a new directory. You can change the color without changing the mapping file.

## Grass and water

The lawn combines broad mowing stripes with tufts of three strokes. The grass on one edge uses the same wrapped root coordinates as the grass on the other. Flower clusters use distance fields for the leaves and petals.

The macOS [scenery generator](../src/scenery/scenery.cpp) uses a bitmap drawing context. The water highlights come from distances to neighboring points in a repeating grid. Fir trees use branching paths and clipped gradients. The generator converts coverage at the edges of a cutout to binary alpha for the software renderer. Each tile has a fixed random stream. Different graphics libraries or PNG encoders can still produce different bytes on other systems.
