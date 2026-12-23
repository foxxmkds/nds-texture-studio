# Supported games

| Game | Version | Textures found | Result |
| --- | --- | --- | --- |
| Mario Kart DS | USA, Europe | about 1,370 | **Fully supported.** Sorted by cup and course. Checked against 54 races in the emulator |
| CTGP (a mod of Mario Kart DS) | Europe | about 2,900 | Opens. The original courses are sorted, but all new tracks are together under **Other scenes** > **Unused courses**. Packs not tested in the emulator |
| New Super Mario Bros. | USA | 796 | **Works.** The emulator loaded a pack in the intro, on the first map and in level 1-1. Later levels are not tested |
| Super Mario 64 DS | USA (Rev 1) | none | Doesn't work: its models have a format of their own |
| Tetris DS | USA | none | Doesn't work: its textures have a format of their own |

Nothing else has been tested yet. The Japanese and Korean versions of Mario Kart DS should be recognised, but nobody has tried them.

## Will my game work?

It has a good chance if it uses **Nintendo's own 3D format**, the one with the file types `.nsbmd`, `.nsbtx`, `.nsbtp` and `.spa`. Many 3D games do. The page also looks inside NARC archives and files compressed with LZ10 or LZ11.

It won't find anything if the game has a format of its own or uses another kind of compression. You need no knowledge of any of this: open the game, and the page says how many textures it found.

Even in a supported game, some things stay as they are:

- **2D graphics:** menus, fonts, the displays during the game, maps, and backgrounds and figures that are not 3D. In New Super Mario Bros. this includes the backgrounds and most of the ground and blocks. Most enemies are 3D and do change.
- **Textures the game makes while it runs**, such as name tags or emblems drawn by the player.
- **Textures with colours the game changes while it runs.** For Mario Kart DS, the page knows the standard karts, emblems and R.O.B. For other games, such textures may be missing from the pack and appear in their original form.

Sometimes a file doesn't say which colours belong to a texture. The page then guesses, and marks the texture with "Colours are a guess". A wrong guess does no harm: the emulator doesn't recognise the texture and shows the original.

## Report a game

[Open an issue](https://github.com/foxxmkds/nds-texture-studio/issues/new) with:

- the name of the game and its region
- how many textures the page found, or its message
- whether the pack worked in the emulator, and where in the game you looked

**Please don't attach the ROM, textures or a pack.** Screenshots of the page with game textures in them don't belong in an issue either.

## If the page can't read your game

There is a harder way for people who know the command line. The emulator can save the textures while you play. You enlarge or repaint them yourself, and the [command line tools](command-line.md) put your images into a pack. These tools don't enlarge anything, and you have to compile them first.
