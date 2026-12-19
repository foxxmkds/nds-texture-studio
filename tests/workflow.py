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
ROOT = Path(__file__).resolve().parents[1]
PROFILES = ROOT / "profiles"
GROUND_MAP = PROFILES / "mc-ground.map"
SCENERY_MAP = PROFILES / "mc-scenery.map"


def run(*args, fail=False, message=None):
    result = subprocess.run(args, capture_output=True, text=True, timeout=90)
    if result.returncode < 0 or bool(result.returncode) != fail:
        raise AssertionError(f"{args} returned {result.returncode}\n{result.stdout}\n{result.stderr}")
    if message:
        assert message in result.stderr, result.stderr
    elif not fail:
        assert "Warning:" not in result.stderr, result.stderr
    return result.stdout


def chunk(tag, data):
    return (struct.pack(">I", len(data)) + tag + data +
            struct.pack(">I", zlib.crc32(tag + data)))


def synthetic(directory, name, size, color_type=6, extra=b""):
    pixel = {0: b"\x18", 2: b"\x18\x74\xd0", 3: b"\0", 6: b"\x18\x74\xd0\xff"}[color_type]
    raw = pixel * size
    prefix = b"\x89PNG\r\n\x1a\n"
    header = struct.pack(">IIBBBBB", size, size, 8, color_type, 0, 0, 0)
    image = zlib.compress((b"\x00" + raw) * size)
    path = directory / name
    path.write_bytes(prefix + chunk(b"IHDR", header) + extra + chunk(b"IDAT", image) + chunk(b"IEND", b""))
    return path


def test_demo(work):
    demo = work / "demo"
    script = ROOT / "examples" / "demo.py"
    run(sys.executable, script, demo)
    run(sys.executable, script, demo, fail=True)
    keys = run(PACK, "catalog", demo / "captures").splitlines()
    assert len(set(keys)) == 2 and all(key.startswith("16x8-") for key in keys)
    tiles = demo / "tiles"
    pack = demo / "pack"
    run(PACK, "build", pack, tiles, demo / "demo.map")
    assert sorted(p.name for p in pack.iterdir()) == keys
    for key in keys:
        assert (pack / key).read_bytes() == (tiles / "checks.png").read_bytes()
    output = run(PACK, "check", pack)
    assert output.count("4x  ") == 2 and "Checked 2 replacements" in output


def test_loader_limits(work):
    pack = work / "limits"
    pack.mkdir()
    key = f"8x8-{'0' * 64}.png"
    for kind, transparent in [(0, b"\0\x18"), (2, b"\0\x18\0\x74\0\xd0")]:
        synthetic(pack, key, 16, kind, chunk(b"tRNS", transparent))
        run(PACK, "check", pack, fail=True, message="Export as RGBA")
    palette = chunk(b"PLTE", b"\x18\x74\xd0") + chunk(b"tRNS", b"\0")
    tile = synthetic(pack, key, 16, 3, palette)
    run(PACK, "check", pack)
    tile.write_bytes(tile.read_bytes()[:-12])
    run(PACK, "check", pack, fail=True, message="end chunk")

    # Sparse padding after IEND exercises the inclusive file limit.
    tile = synthetic(pack, key, 16)
    with tile.open("r+b") as output:
        output.truncate(64 * 1024**2)
        run(PACK, "check", pack)
        output.truncate(64 * 1024**2 + 1)
    run(PACK, "check", pack, fail=True, message="64 MiB")
    profile = work / "limits.map"
    profile.write_text(f"{key} {key}\n")
    out = work / "oversize"
    run(PACK, "build", out, pack, profile, fail=True, message="64 MiB")
    assert not out.exists()

    # Count decoded RGBA8 bytes once per key, even for one shared gray tile.
    synthetic(work, "large.png", 4096, 0)
    rows = [f"large.png 128x128-{i:064x}.png\n" for i in range(5)]
    profile.write_text("".join(rows[:4]))
    run(PACK, "build", work / "at-budget", work, profile)
    profile.write_text("".join(rows))
    run(PACK, "build", out, work, profile, message="256 MiB")
    run(PACK, "check", out, message="256 MiB")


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
        test_demo(Path(temp))
        test(Path(temp))
        test_loader_limits(Path(temp))
