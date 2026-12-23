# Building packs on the command line

Most people don't need this page: the [website](../README.md) makes packs without any installation. These tools are for scripts, for artwork that is drawn by code, and for games the website can't read, because they work from textures captured in the emulator.

Use `nds-pack` to match your own PNGs to captured Nintendo DS **3D textures**. It reads a plain text map, checks the artwork and copies each tile under the filename the software renderer expects. You can package a different game or scene without editing C++.

## Quick start without a game

You'll need CMake 3.16+, a C++17 compiler and libpng 1.6 with simplified I/O. Python 3.9+ runs the tests and the [synthetic example](../examples/demo.py) using only its standard library. For a tools-only build, configure with `-DBUILD_TESTING=OFF` and skip the tests and demo.

On macOS, install the Xcode command line tools and run `brew install cmake libpng pkgconf`. On Debian or Ubuntu, use `sudo apt-get install build-essential cmake libpng-dev pkg-config python3`. Run these commands from the repository root.

```sh
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build --parallel 2
(cd build && ctest --output-on-failure)
python3 examples/demo.py out/demo
./build/nds-pack catalog out/demo/captures
./build/nds-pack build out/demo/pack out/demo/tiles out/demo/demo.map
./build/nds-pack check out/demo/pack
```

Look for `Checked 2 replacements`. Open `out/demo/demo.map` to see how two 16 × 8 checkerboards with different palettes share one 64 × 32 tile. Edit `out/demo/tiles/checks.png` and pick a fresh pack directory to try another build. The demo also requires a fresh output directory.

<details>
<summary>Windows with Visual Studio, vcpkg and PowerShell</summary>

Install the C++ desktop workload, CMake, Python and vcpkg. With `VCPKG_ROOT` pointing to your vcpkg checkout, run these commands from the repository root.

```powershell
& "$env:VCPKG_ROOT/vcpkg.exe" install libpng:x64-windows
cmake -S . -B build -A x64 "-DCMAKE_TOOLCHAIN_FILE=$env:VCPKG_ROOT/scripts/buildsystems/vcpkg.cmake"
cmake --build build --config Release
Push-Location build
ctest -C Release --output-on-failure
Pop-Location
py -3 examples/demo.py out/demo
./build/Release/nds-pack.exe catalog out/demo/captures
./build/Release/nds-pack.exe build out/demo/pack out/demo/tiles out/demo/demo.map
./build/Release/nds-pack.exe check out/demo/pack
```

</details>

## Use your own artwork

1. Use a compatible software renderer to capture the scene into a private directory. Run `./build/nds-pack catalog /absolute/path/to/captures` to list the native filenames.
2. Draw your replacement in a separate `tiles` folder. Preserve the sheet layout and transparent areas. Scale both axes equally by 2, 4, 8, 16 or 32, up to 4096 pixels per axis.
3. Save a text file named `my.map`. Each line contains a tile name, whitespace and the **full filename from the catalog**. See [Making a pack](how-it-works.md#making-a-pack) for a sample row and accepted filenames.
4. Build and check the new pack.

```sh
./build/nds-pack build out/my-pack tiles my.map
./build/nds-pack check out/my-pack
```

Prefer **RGBA8** for transparent tiles. WiDeScreen 1.1.1 reads indexed palette transparency but ignores the single transparent color in RGB and grayscale PNGs. The checker rejects those color keys and files larger than **64 MiB**. It warns if the mapped sheets together would exceed the **256 MiB** resident budget at four bytes per pixel. A larger pack can work when only some sheets are loaded at once. The renderer falls back to original textures when a sheet won't fit.

## Capture and play

The downloads of [DeSmuME WiDeScreen 1.2.0-rc1](https://github.com/foxxmkds/desmume-widescreen/releases/tag/1.2.0-rc1) for Windows, macOS and Linux can capture and load textures. Its [TEXTURE_PACKS.md](https://github.com/foxxmkds/desmume-widescreen/blob/1.2.0-rc1/TEXTURE_PACKS.md) explains how to build it yourself. Select **SoftRasterizer**. OpenGL bypasses these packs, and 2D screen graphics are outside their scope.

[Load a pack](load-a-pack.md#from-a-terminal) shows how to set the variables below on each system.

Before launching the emulator or host, set `NDS_TEXTURE_DUMP` to an existing, empty, **absolute** directory for private captures. Visit the scene and quit. Unset the dump variable, set `NDS_TEXTURE_PACK` to the absolute path of your built pack, then restart. A match prints the key and scale to stderr. Restart again after changes. Keep captures, game files and third-party artwork separate from the tools.

## Optional generators

The [procedural examples](how-it-works.md#optional-generator-examples) draw six ground textures on all platforms. A macOS generator draws five additional scenery textures. These are fixed sets of surfaces. Supply your own artwork and map for another scene.
