# Load a pack in the emulator

Texture packs work in DeSmuME WiDeScreen, a version of the emulator DeSmuME. Other emulators can't load them.

## 1. Get the emulator

Open the [releases page](https://github.com/foxxmkds/desmume-widescreen/releases) and take the newest version, also if it is marked **Pre-release**. Under **Assets**, download the file for your system:

| System | The file ends with |
| --- | --- |
| Windows | `win-x64.zip` |
| macOS 12 or newer | `macos-universal.zip` |
| Linux, Ubuntu 24.04 or similarly new | `linux-x64.zip` |

Take the one that starts with **`desmume-widescreen`**, not `desmume-interface`. Unzip it into a folder of its own. On a Mac, move DeSmuME to your Applications folder.

The steps below need version 1.2.0-rc2 or newer. It is a test version. On Windows, automated tests check it, but nobody has played with it by hand yet. Please [report](https://github.com/foxxmkds/desmume-widescreen/issues) what doesn't work.

On Linux, start `desmume` in the `gtk` folder. If a double click does nothing, open a terminal in the unzipped folder and enter `./gtk/desmume`. The program in the `cli` folder has no menus.

### If it doesn't start

- **Windows says "Windows protected your PC":** select **More info**, then **Run anyway**. The program isn't signed.
- **Windows says that `VCRUNTIME140.dll`, `VCRUNTIME140_1.dll` or `MSVCP140.dll` is missing:** install the [Visual C++ Redistributable](https://aka.ms/vs/17/release/vc_redist.x64.exe) from Microsoft.
- **Linux says that a library is missing:** the emulator needs GTK 3, SDL2, libpcap and ALSA. On Ubuntu 24.04, enter `sudo apt install libgtk-3-0t64 libsdl2-2.0-0 libpcap0.8t64 libasound2t64` in a terminal.
- **A Mac blocks the app:** open **System Settings** > **Privacy & Security** and allow it there.
- **Your Mac has a version older than macOS 12:** take [1.2.0-rc1](https://github.com/foxxmkds/desmume-widescreen/releases/tag/1.2.0-rc1) and [load the pack from a terminal](#from-a-terminal).

## 2. Prepare the pack

Unzip it into a folder of its own. The PNG files must lie directly in that folder, not in another folder inside it. Don't rename them.

## 3. Switch to SoftRasterizer

Packs only work with the software renderer. With OpenGL you see the original textures. Start the emulator and look here:

| System | Where to find the setting |
| --- | --- |
| Windows | **Config** > **3D Settings** > **3D Rendering Engine** > **SoftRasterizer** |
| macOS | **Emulation** > **Show 3D Rendering Settings...** > **3D Rendering Engine** > **SoftRasterizer** |
| Linux | **Config** > **Graphics settings** > **SoftRasterizer** |

On a Mac, also press **Save Settings as Default** in that window. Otherwise the emulator forgets the choice when you close it.

## 4. Turn on the pack

1. Open **HD Texture Packs**. It is in the **Config** menu on Windows and Linux, and in the **Emulation** menu on a Mac.
2. Tick **Enable texture pack** and choose the folder with the PNG files.
3. Select **Apply / Reload**. If the game is paused, resume it.

![The HD Texture Packs window on a Mac: statistics at the top, then a checkbox and a folder for the pack and another pair for captured textures](images/emulator.webp)

The window on Windows:

![The same window on Windows: two checkboxes with folder fields, a line of statistics and the button Apply / Reload](images/emulator-windows.webp)

The window on Linux:

![The same window on Linux: two checkboxes with folder fields, statistics and the button Apply / Reload](images/emulator-linux.webp)

The emulator forgets this when it closes. Turn the pack on again after each start.

The item isn't there? Then you have an older version, for example 1.2.0-rc1. Get the newest one, or start the pack from a terminal.

### From a terminal

A terminal is a window where you type commands. Close the emulator first. You need these steps each time you want to play with the pack. If you start the emulator with a double click, it shows the original textures.

**Windows**

1. Open the folder with the emulator in File Explorer.
2. Click the address bar at the top, type `powershell` and press Enter. A window for commands opens.
3. Enter the two lines below. Put the path of your pack between the quotation marks. To copy that path, open the pack's folder and click its address bar.

```powershell
$env:NDS_TEXTURE_PACK = "C:\packs\mario-kart"
.\DeSmuME-VS2022-x64-Release.exe
```

**macOS**

1. Open the app **Terminal**.
2. Enter the line below. Put the path of your pack between the quotation marks. To get that path, select the folder in Finder and press Option-Command-C.

```sh
NDS_TEXTURE_PACK="/Users/you/packs/mario-kart" /Applications/DeSmuME.app/Contents/MacOS/DeSmuME
```

**Linux**

Open a terminal in the folder with the emulator and enter this line with the path of your pack:

```sh
NDS_TEXTURE_PACK="$HOME/packs/mario-kart" ./gtk/desmume
```

If it says `Permission denied`, enter `chmod +x gtk/desmume` once and try again.

Then open your game as usual. On a Mac or Linux, the terminal shows a line such as `[texture-pack] loaded 64x64-….png at 4x` for each texture that is replaced.

## If nothing changes

- **Is the renderer SoftRasterizer?** With OpenGL, no pack works.
- **Is it the right folder?** It must be the one that directly holds the PNG files. In a terminal, the path must be complete.
- **Is it the same game?** A pack made from the European version may not fit everything in the USA version. Make the pack from the file you play.
- **Did you tick that course?** A pack only holds what was ticked.
- **Is it a 3D texture at all?** Menus, fonts and the displays during a race, such as the lap counter and the item box, stay as they are.
- **Did you change a PNG?** Select **Apply / Reload**. If you use the terminal, restart the emulator.
- **Is only one texture missing?** On a Mac or Linux, look for `[texture-pack] skipping` in the terminal. The line ends with the reason.

## If textures stop changing after a while

The emulator loads a texture when the game first shows it, and keeps up to 256 MB of them. A course of Mario Kart DS takes up to about 20 MB at 4×, and karts, items and effects about 50 MB. With a pack of the whole game, that limit can fill up after many courses. **Apply / Reload** empties it. If you use the terminal, restart the emulator. Large images of your own fill it sooner: a 4096 × 4096 image alone takes 64 MB.
