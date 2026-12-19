"""End-to-end tests, using freshly generated and synthetic textures only."""
import hashlib
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import zlib

GROUND, PACK = sys.argv[1:3]
SCENERY = sys.argv[3] if len(sys.argv) > 3 else None
PROFILES = Path(__file__).resolve().parents[1] / "profiles"
GROUND_MAP = PROFILES / "mc-ground.map"
SCENERY_MAP = PROFILES / "mc-scenery.map"


def run(*args, fail=False):
    result = subprocess.run(args, capture_output=True, text=True, timeout=90)
    if result.returncode < 0 or bool(result.returncode) != fail:
        raise AssertionError(f"{args} returned {result.returncode}\n{result.stdout}\n{result.stderr}")
    return result.stdout


def synthetic(directory, name, size):
    def chunk(tag, data):
        return (struct.pack(">I", len(data)) + tag + data +
                struct.pack(">I", zlib.crc32(tag + data)))

    raw = b"\x18\x74\xd0\xff" * size
    prefix = b"\x89PNG\r\n\x1a\n"
    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    image = zlib.compress((b"\x00" + raw) * size)
    path = directory / name
    path.write_bytes(prefix + chunk(b"IHDR", header) + chunk(b"IDAT", image) + chunk(b"IEND", b""))
    return path


def test(work):
    for exe in [GROUND, PACK] + ([SCENERY] if SCENERY else []):
        run(exe, "--help")
        run(exe, fail=True)

    tiles = work / "generated tiles"
    run(GROUND, "--out", tiles, "--style", "classic", "--scale", "4")
    assert len(list(tiles.glob("*.png"))) == 6
    road = tiles / "road.png"
    classic = road.read_bytes()
    assert struct.unpack_from(">II", classic, 16) == (512, 64)
    run(GROUND, "--out", tiles, fail=True)
    assert road.read_bytes() == classic
    run(GROUND, "--out", tiles, "--scale", "4", "--force")
    assert road.read_bytes() != classic
    run(GROUND, "--out", tiles, "--scale", "3", "--force", fail=True)
    run(GROUND, "--out", tiles, "--style", "unknown", fail=True)
    maps = [GROUND_MAP]
    if SCENERY:
        run(SCENERY, "--out", tiles)
        run(SCENERY, "--out", tiles, fail=True)
        maps.append(SCENERY_MAP)

    (tiles / "private.txt").write_text("never copy me")
    built = work / "pack"
    run(PACK, "build", built, tiles, *maps)
    assert len(list(built.iterdir())) == (11 if SCENERY else 6)
    assert "4x" in run(PACK, "check", built)
    run(PACK, "build", built, tiles, *maps, fail=True)
    (built / "unexpected.txt").touch()
    run(PACK, "check", built, fail=True)
    old = work / "duplicate"
    run(PACK, "build", old, tiles, GROUND_MAP, GROUND_MAP, fail=True)
    assert not old.exists()

    dump = work / "native"
    dump.mkdir()
    key = "8x8-" + hashlib.sha256(b"\x18\x74\xd0\xff" * 64).hexdigest() + ".png"
    synthetic(dump, key, 8)
    assert run(PACK, "catalog", dump).strip() == key
    run(PACK, "check", dump, fail=True)
    replacement = synthetic(tiles, "custom.png", 16)
    profile = work / "test.map"
    for line in ["", "# Empty", "road.png bad-key", "road.png " + key, "missing.png " + key,
                 "../custom.png " + key, "custom.png " + key + " unexpected"]:
        profile.write_text(line)
        run(PACK, "build", old, tiles, profile, fail=True)
        assert not old.exists()
    profile.write_text("custom.png " + key + " # inline comment\n")
    run(PACK, "build", old, tiles, profile)
    dest = old / key
    assert dest.read_bytes() == replacement.read_bytes()
    assert "2x" in run(PACK, "check", old)
    dest.write_bytes(dest.read_bytes()[:36])
    run(PACK, "check", old, fail=True)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as temp:
        test(Path(temp))
