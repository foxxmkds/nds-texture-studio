# From a surface to a texture pack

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

## Making a pack

1. Enable the companion renderer’s capture mode with `NDS_TEXTURE_DUMP` pointing to an empty, absolute, private directory. Visit the scene, then quit the emulator. Keep captures separate from the artwork you intend to distribute.
2. Run `./build/nds-pack catalog /absolute/path/to/captures`. This checks native dimensions and lists the keys. Use the captured layout to identify a surface. Identify which edges repeat and which areas must remain transparent.
3. Draw your replacement as a PNG. Scale both axes equally by 2, 4, 8, 16 or 32. Neither dimension may exceed 4096 pixels. Store the file in a tile directory under a simple name such as `road.png`.
4. Create a plain text map. Each row has a tile filename, whitespace and the exact native filename. Lines starting with `#` are comments. Filenames can contain ASCII letters, numbers, periods, underscores and hyphens and must start with a letter or number. Use a lowercase `.png` suffix. Copy the full key, including the dimensions and extension.

For example, the following row comes from the included [ground map](../profiles/mc-ground.map).

```text
road.png  128x16-9bff8b2ec601fd43b59fa5faed47c6d8525e5186a8aed75b38c1c4585c59dbf6.png
```

Save that row as `road.map`. If you generated the quick-start tiles, the following commands build a one-file pack.

```sh
./build/nds-pack build out/road tiles road.map
./build/nds-pack check out/road
```

The builder validates all rows, decodes the PNGs and copies only listed files. It rejects duplicate keys, invalid dimensions, paths outside the tile folder and existing output directories. The checker verifies filenames, dimensions and decodability. It cannot tell whether a drawing fits the intended surface.

## Why the filename stays the same

The renderer computes SHA-256 over the decoded native RGBA8 bytes in row order, including the colors selected by the palette. A key combines the original width, height and lowercase digest. The renderer looks for a PNG under this key before filtering. The artist can edit the replacement repeatedly without changing the key. Hashing a PNG file would also include compression and metadata and would produce a different value.

The lookup is per texture. Two objects with the same decoded pixels and dimensions get the same replacement. A single sheet may contain unrelated objects. A changed palette can require a second mapping. When a texture looks wrong, isolate a single key and check the framing, aspect ratio, wrap direction and alpha before adding more entries.
