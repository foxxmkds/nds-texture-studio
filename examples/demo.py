"""Create a tiny, game-independent input set for nds-pack using only Python."""
import argparse
import hashlib
from pathlib import Path
import struct
import zlib


def chunk(name, data):
    return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))


def checkerboard(path, scale, light):
    width, height = 16 * scale, 8 * scale
    dark = bytes.fromhex("163048ff")
    rows = [b"".join(light if (x // (4 * scale) + y // (4 * scale)) % 2 else dark
                     for x in range(width)) for y in range(height)]
    header = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    data = zlib.compress(b"".join(b"\0" + row for row in rows))
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) +
                     chunk(b"IDAT", data) + chunk(b"IEND", b""))
    return hashlib.sha256(b"".join(rows)).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="a new directory")
    root = parser.parse_args().output
    try:
        root.mkdir(parents=True)
    except FileExistsError:
        parser.error(f"Choose a new directory. Already exists at {root}")
    captures = root / "captures"
    tiles = root / "tiles"
    captures.mkdir()
    tiles.mkdir()

    # Two synthetic palettes have different native keys but share one replacement.
    with (root / "demo.map").open("w", encoding="ascii") as mapping:
        for color in ("75c9f0ff", "edbfaaff"):
            temporary = captures / "native.png"
            digest = checkerboard(temporary, 1, bytes.fromhex(color))
            key = f"16x8-{digest}.png"
            temporary.rename(captures / key)
            mapping.write(f"checks.png  {key}\n")
    checkerboard(tiles / "checks.png", 4, bytes.fromhex("f7ce55ff"))


if __name__ == "__main__":
    main()
