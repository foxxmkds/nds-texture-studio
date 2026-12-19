# NDS Texture Tools

Generate high-resolution PNG textures from C++ drawing routines, then match them to the textures a Nintendo DS emulator sees at runtime. You can run the generators, build a pack and inspect every pixel without a game, emulator or network connection.

The examples were made for Mario Circuit in Mario Kart DS. Start with [the road and grass functions](src/ground.cpp) if you want to see how the textures were made. [The scenery examples](src/scenery/scenery.cpp) use CoreGraphics on macOS. [The pack builder](src/pack.cpp) also accepts your own PNGs.

## Quick start

Use a C++17 compiler, CMake 3.16 or newer and libpng 1.6 with simplified I/O. Tests use Python 3.9 or newer. To build without Python, add `-DBUILD_TESTING=OFF` to the configure command and skip the test step.

| Platform | Dependencies |
| --- | --- |
| macOS | Install the Xcode command line tools, then run `brew install cmake libpng pkgconf` |
| Debian or Ubuntu | `sudo apt-get install build-essential cmake libpng-dev pkg-config python3` |

From the repository root, build and generate six ground textures.

```sh
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build --parallel 2
(cd build && ctest --output-on-failure)
./build/nds-ground --out tiles
./build/nds-pack build out/ground tiles profiles/mc-ground.map
./build/nds-pack check out/ground
```

Open `tiles/road.png` and `tiles/lawn.png` to see the artwork. The six files in `out/ground` contain the same pixels, now named for an emulator with compatible replacement support.

On macOS, add five scenery textures to the same tile directory and build an eleven-texture pack.

```sh
./build/nds-scenery --out tiles
./build/nds-pack build out/combined tiles profiles/mc-ground.map profiles/mc-scenery.map
./build/nds-pack check out/combined
```

The generators refuse to replace existing tiles unless you specify `--force`. The pack builder always requires a new output directory. You can run `--help` on any of the three commands.

## What the code draws

| Generator | Output | Options |
| --- | --- | --- |
| `nds-ground` | Lawn, sand, grassy bank, dirt, asphalt and the transition between surfaces | `--style classic` or `--style deluxe` (default), `--scale 4`, `8`, `16` (default) or `32` |
| `nds-scenery` | Water, stone, shingles, fir trees and a grass edge | macOS, fixed 16× |

Run `./build/nds-ground --out tiles-classic --style classic` to compare the two road designs side by side. The [drawing guide](docs/how-it-works.md) follows one road tile from a coordinate through noise, paint, shadows and sampling.

## Using a pack

The two [example maps](profiles) fit Mario Circuit in the European version of Mario Kart DS. They contain dimensions and identifiers. You need a compatible software renderer to see the results in a game. [WiDeScreen 1.1.1](https://github.com/foxxmkds/desmume-widescreen/releases/tag/1.1.1) includes texture pack support out of the box, and the companion patch for [mkdasher’s WiDeScreen 1.0.0 base](https://github.com/mkdasher/desmume-widescreen/tree/b9c7b658eb8429e6dbd087f402e6606a667cffa7) adds the same feature. In a patched build, point `NDS_TEXTURE_PACK` at the absolute path to the pack folder before launch. The unmodified 1.0.0 fork does not load these packs.

For a new course, start with a private capture and a two-column mapping file. See [Making a pack](docs/how-it-works.md#making-a-pack). Different releases or palettes can change the keys.

## Scope

This repository contains source code, tests and mapping text. The 11 examples cover part of the recording. The character, kart, sponsor graphics, HUD, meshes, lighting and recording pipeline are outside its scope. The code draws new pixels from formulas and vector shapes. Screenshots of Mario Kart 8 Deluxe informed the palette and curb treatment. The generators do not load images from that game.

This is an independent project. The filenames for game textures are useful for matching. Keep captured images, game files and any third-party art separate from the source tree.

## License

The distribution license for these tools is still undecided.
