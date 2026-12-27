# NDS Texture Studio

**Makes HD texture packs for Nintendo DS games, in your browser, from your own copy of the game.**

[**Open NDS Texture Studio**](https://foxxmkds.github.io/nds-texture-studio/)

Choose your `.nds` file, look through the game's 3D textures, and save a pack with every texture at four times its size. You can also replace any texture with your own image. The pack works in the emulator [DeSmuME WiDeScreen](https://github.com/foxxmkds/desmume-widescreen).

![The start page: a race track, pixelated on the left of a red and white divider and sharp on the right](docs/images/start.webp)

- **Nothing to install.** It is a web page. Reading the game and enlarging the textures both happen in your browser.
- **Nothing is uploaded.** Once the page says Ready, you can turn off your internet and everything still works.
- **Other colours, if you like.** Give single textures or the whole pack a look, such as Sunny or Evening, make your own filter and share it as a link, or keep the colours of the game.
- **Your own artwork.** Drop a PNG on a texture, or add a whole folder at once.
- **Your game file stays as it is.** The emulator swaps the textures while you play. Saves, physics and timing don't change.

## Make your first pack

1. Open the [page](https://foxxmkds.github.io/nds-texture-studio/) in Chrome, Edge, Firefox or Safari on a computer.
2. Choose your `.nds` file, or drop it anywhere on the page.
3. In Mario Kart DS, open a cup and tick the courses you want. Karts, items and effects are already ticked, and so is Mario Circuit in the Star Cup. Untick what you don't want. For other games, all textures are ticked.
4. If you want other colours, pick a [look](docs/looks.md) below the comparison.
5. Choose **Best quality** or **Fast**, then press **Create texture pack**. For one course with all karts and items, Best quality takes about 1½ minutes on a fast computer (Apple M4 Max) and Fast about 30 seconds. Keep the window in front while it works.
6. Save the ZIP, unzip it, and [load it in the emulator](docs/load-a-pack.md).

![The page with a game open: courses on the left, textures in the middle, a comparison of one texture on the right](docs/images/textures.webp)

![The finished pack: a button that saves the ZIP and the steps for loading it in the emulator](docs/images/ready.webp)

**Settings** at the top gives the page one of 16 colours, light or dark, and sets what lies behind the textures and how much room the comparison gets. You can also drag the edges between the areas. Your browser remembers all this, and it has no effect on the pack.

*The pictures on this page show test textures drawn for this project, not textures from a game.*

## Guides

| Guide | What it covers |
| --- | --- |
| [Load a pack](docs/load-a-pack.md) | Getting the emulator, choosing the folder, what to do if nothing changes |
| [Looks](docs/looks.md) | Changing the colours of a pack, adding detail, trying several looks |
| [Custom textures](docs/custom-textures.md) | Painting over a texture, sizes, file names, transparency, sharing your work |
| [Supported games](docs/supported-games.md) | What works, what doesn't, and how to report another game |
| [Command line tools](docs/command-line.md) | Building packs with scripts, and from textures captured in the emulator |

## Which games work?

| Game | Status |
| --- | --- |
| Mario Kart DS (USA and Europe) | **Fully supported**, with textures sorted by cup and course |
| New Super Mario Bros. (USA) | Works, but much of the game is 2D and stays as it is |
| Super Mario 64 DS, Tetris DS | Don't work: they store their textures in formats of their own |

Other games may work if they use Nintendo's own 3D file format, but we haven't tested any more yet. The quickest way to find out is to open yours. [More about supported games](docs/supported-games.md)

## Questions

**Do I need a powerful computer?** Any recent one will do, but it needs about 1.5 GB of free memory for one course, and over 2 GB for a whole game. An older computer takes longer. The page also opens on a phone, but we haven't tested making packs on one.

**Does it change menus, text or the HUD (the lap counter, item box and other displays during a race)?** No. Packs replace 3D textures only. Menus, fonts, maps and most of a 2D game are drawn in another way.

**Does it work in melonDS, on a flashcard or on a real DS?** No. The packs are made for DeSmuME WiDeScreen.

**Where do I get an `.nds` file?** From your own game card. The file is a copy of the whole card, also called a ROM or dump. A computer can't read the card by itself: you need a card reader made for DS games, or a modified console with a tool that copies cards. This project does not offer games and can't help you find them.

**Can I share a pack?** An upscaled pack still contains the game's artwork, which belongs to its owners. Images you drew yourself are yours to share. [How to share only those](docs/custom-textures.md#share-your-work)

**How can I check that nothing is uploaded?** Turn off your internet once the page says Ready. The page also carries a [Content Security Policy](studio/index.html) that stops its code from sending anything to other sites or loading anything from them, and a test watches every request.

## How it works

The page reads the file system inside the ROM, unpacks its archives and finds the textures of the 3D models, animations and particle effects. Each one is decoded exactly as the console would show it. A small AI model then enlarges it four times. Edges of cut-out textures stay hard, and textures that repeat still fit together at the seams. If you picked a look, it is applied last.

DeSmuME WiDeScreen recognises a texture by the SHA-256 of its original pixels. That fingerprint is the file name of the replacement, so the page has to match the emulator to the last pixel. For Mario Kart DS this was checked against 54 races recorded in the emulator.

Two models from [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) do the enlarging: `realesr-general-x4v3` for Best quality and `realesr-animevideov3` for Fast. They run in [ONNX Runtime Web](https://github.com/microsoft/onnxruntime).

## Build it yourself

You need Node.js 22.18 or newer.

```sh
git clone https://github.com/foxxmkds/nds-texture-studio.git
cd nds-texture-studio/studio
npm ci
npm run build
npm run preview
```

[studio/README.md](studio/README.md) explains the source files and the tests. The C++ tools in `src/` are separate, see [Command line tools](docs/command-line.md).

Bug reports are welcome. Please name the game, its region, your browser and what you saw. **Never attach a ROM or textures from a game.**

## Licence

The code is under the [MIT licence](LICENSE). The models and libraries have [their own licences](studio/public/licenses.txt).

This project is not affiliated with Nintendo. Mario Kart, New Super Mario Bros. and Nintendo DS are trademarks of Nintendo.
