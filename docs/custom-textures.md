# Custom textures

You can replace any texture that [NDS Texture Studio](https://foxxmkds.github.io/nds-texture-studio/) finds: a new road, other kart colours, your own advertising signs. You need an image editor that saves PNG files with transparency, such as GIMP, Krita, Photopea or Photoshop.

![A sign that says START on the left, and the image that replaces it on the right](images/custom.webp)

*A test texture drawn for this project, replaced with another image.*

## Paint over a texture

This is the easiest way to begin, because size, layout and file name are already right.

1. Open your game on the page and find the texture. Click it to see it large, then open **Your own image** below it.
2. Select **Save 4× PNG**. You get the enlarged version, with its [look](looks.md) if you picked one. (**Save original PNG** gives you the small one from the game. The page doesn't take it back in that size: enlarge it first, see [Size](#size).)
3. Paint over it in your image editor and save it as a PNG again. In some editors, such as GIMP, this is called **Export**, because **Save** makes a file that only the editor can read. **Keep the file name and the image size.**
4. Drop the file anywhere on the page. The name says where it belongs.
5. Press **Create texture pack**, save it, and [load it in the emulator](load-a-pack.md).

Your images have a yellow mark, and a look never changes them. They always go into the pack, also when their course isn't ticked. To see or remove them, open **Your images** at the top of the list.

If you only want your own images in the pack, untick everything else.

## Use an image you already have

Select the texture, open **Your own image** and press **Choose a PNG**. The name of the file doesn't matter then.

You can also drop the PNG on the texture. But if the file was saved from this page, its name says where it belongs, and the page follows the name. To use such a file for another texture, press **Choose a PNG**.

### Size

The image must be **2, 4, 8, 16 or 32 times** as wide and as high as the original, and at most 4096 pixels on each side. The page shows the original size under the comparison.

| Original | 2× | 4× | 8× | 16× |
| --- | --- | --- | --- | --- |
| 32 × 32 | 64 × 64 | 128 × 128 | 256 × 256 | 512 × 512 |
| 64 × 128 | 128 × 256 | 256 × 512 | 512 × 1024 | 1024 × 2048 |
| 128 × 128 | 256 × 256 | 512 × 512 | 1024 × 1024 | 2048 × 2048 |

4× or 8× is enough for most textures. Larger images need much more memory in the emulator, and you only see the difference close up.

### Many images at once

Open **Your own image** below the comparison and press **Add PNGs or a pack**. You can also drop several files, a folder or a ZIP on the page. The page finds the right texture by the file name:

1. Files saved from this page always fit, such as `64x64-0b9f….png`. The long code in the name is the fingerprint of one single texture. Additions like `(1)` are fine.
2. Otherwise the game's own name works, such as `road.png` for the texture `road`, if only one texture has that name.

All your images together can take up to 256 MB.

## Make it look right in the game

- **Keep the layout.** One texture often holds several parts, such as a face, a hand and a shoe. The 3D model picks its part by position, so each must stay where it is.
- **Keep the edges matching.** Roads, grass and walls repeat. The right edge must continue at the left, and the bottom at the top. Most editors have an offset or wrap-around function for checking this.
- **Mind mirrored textures.** Trees, signs and emblems are often stored as one half, and the game mirrors it. Text in such a texture appears backwards on one side.
- **Leave holes empty.** What is transparent in the original should stay fully transparent. If the original has hard edges, keep them hard: each pixel is either solid or empty. A soft edge that was mixed with a white or black background can show up as a line.
- **Expect some tinting.** Games can darken or colour a texture, for example in tunnels. If a texture looks grey in the file but coloured in the game, the game adds the colour.
- **Look for copies.** Many things have several textures, one for each colour or for a view from far away. If your image vanishes when you drive away, there is a smaller one for the distance.

## Work on a pack over several days

The page forgets everything when you close it. Keep your finished PNGs in a folder of their own, and drop that folder on the page next time.

You can also drop a pack you saved earlier, up to 256 MB. Then **all** images in it count as yours, also the upscaled ones from the game.

## Share your work

Images you drew yourself are yours to share. Upscaled textures, and paintings on top of them, still contain artwork that belongs to the makers of the game.

To share only your own work:

1. Open the page again and add only the PNGs you made yourself. Don't load an earlier pack.
2. Untick everything else.
3. Open **Your images** at the top of the list and check that it shows only your own work.
4. Create the pack.

Say which game and region it was made for. **Don't share ROMs or original textures.**

The page removes hidden information such as the author, the editing program and the place from PNGs before they go into a pack.

## If the page refuses an image

| Message | What to do |
| --- | --- |
| It must be 2, 4, 8, 16 or 32 times … | Change the image to one of the sizes in the message |
| The name … does not match a texture of this game | Drop the file on its texture, or give it back the name it was saved with |
| Several textures have this name | Drop it on the right one |
| Save the image without interlacing first | Turn off Interlacing or Adam7 when you export the PNG |
| … is not a PNG | Export it as PNG. Renaming a JPG is not enough |

## For the curious

The file name consists of the original size and the fingerprint, a SHA-256 of the texture's original pixels as the emulator decodes them. [How it works](how-it-works.md#why-the-filename-stays-the-same) explains why, and [Command line tools](command-line.md) shows how to build packs with scripts.
