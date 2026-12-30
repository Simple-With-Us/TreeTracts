"""Build the three dated base layers outside the source tree.

Usage: python3 prepare_photos.py PHOTOS.json OUT_FOLDER

The input is the photo list accepted by pack.py.  Only the operator preparing
these optional assets needs Pillow.  The raw JPEG pieces stay byte-for-byte
identical.  The overview is for orientation only.
"""

import base64
import hashlib
import io
import json
import math
import os
import re
import sys
from pathlib import Path

from PIL import Image

# Reject outliers before combining integers and floats in tile arithmetic.
MAX_COORDINATE = 1 << 20
READ_CHUNK = 65536
# Match an escape pair, a lone backslash at a chunk boundary, or a delimiter.
OBJECT_TOKENS = re.compile(r'\\.?|["{}]', re.DOTALL)


def emit(folder, data, extension):
    digest = hashlib.sha256(data).hexdigest()
    filename = f"{digest}.{extension}"
    destination = folder / filename
    if destination.exists():
        if destination.read_bytes() != data:
            raise ValueError(f"Existing photo does not match {filename}")
    else:
        with destination.open("xb") as stream:
            stream.write(data)
    return "photos/base/" + filename


def valid_number(number):
    """True for a finite number inside the coordinate ceiling."""
    if type(number) is int:
        return -MAX_COORDINATE <= number <= MAX_COORDINATE
    if type(number) is float:
        return math.isfinite(number) and -MAX_COORDINATE <= number <= MAX_COORDINATE
    return False


def validate_layout(photo):
    """Check the complete date and tile layout without decoding or writing JPEGs."""
    if not isinstance(photo.get("name"), str) or not photo["name"].strip():
        raise ValueError("Invalid photo name")
    tiles = photo.get("tiles")
    if not isinstance(tiles, list) or not 1 <= len(tiles) <= 128:
        raise ValueError("Invalid tile count")
    for t in tiles:
        if not isinstance(t, dict) or not isinstance(t.get("d"), str) or not t["d"]:
            raise ValueError("Invalid photo tile")
        if not all(valid_number(t.get(k)) for k in ("x", "y", "w", "h")):
            raise ValueError("Invalid photo bounds")
        if min(t["x"], t["y"]) < 0 or min(t["w"], t["h"]) <= 0:
            raise ValueError("Invalid tile size or origin")
    width = max(t["x"] + t["w"] for t in tiles)
    height = max(t["y"] + t["h"] for t in tiles)
    if not (2016 <= width <= 2018 and 1880 <= height <= 1882):
        raise ValueError("Unexpected base layer extent")

    # Use common pixel edges so adjacent pieces meet exactly after reduction.
    scale = 1600 / width
    canvas_size = (1600, round(height * scale))
    overview_area = 0
    boxes = []
    for t in tiles:
        x, y = t["x"], t["y"]
        left, top, right, bottom = [
            round(v * scale) for v in (x, y, x + t["w"], y + t["h"])
        ]
        if right <= left or bottom <= top:
            raise ValueError("Tile is narrower than one overview pixel")
        if any(left < r and right > l and top < b and bottom > a for l, a, r, b in boxes):
            raise ValueError("Overlapping tiles in base layer")
        boxes.append((left, top, right, bottom))
        overview_area += (right - left) * (bottom - top)
    if overview_area != canvas_size[0] * canvas_size[1]:
        raise ValueError("The base layer has missing tiles")
    return width, height, canvas_size, boxes


def has_private_metadata(image):
    # Older Pillow releases may expose XMP only in the raw JPEG marker list.
    # Reject every APP1 segment, including extended XMP, and every comment.
    return (
        any(marker in ("APP1", "COM") for marker, _ in image.applist)
        or bool(image.getexif())
        or "xmp" in image.info
        or "comment" in image.info
    )


def prepare_one(photo, folder):
    width, height, canvas_size, boxes = validate_layout(photo)
    canvas = Image.new("RGB", canvas_size, (32, 38, 31))
    pieces = []
    for t, (left, top, right, bottom) in zip(photo["tiles"], boxes, strict=True):
        tile = {k: t[k] for k in ("x", "y", "w", "h")}
        data = base64.b64decode(t["d"], validate=True)
        with Image.open(io.BytesIO(data), formats=["JPEG"]) as image:
            if image.width > 4096 or image.height > 4096:
                raise ValueError("Oversized base photo tile")
            if has_private_metadata(image):
                raise ValueError("Unexpected metadata in base photo")
            if abs(image.width * t["h"] / t["w"] - image.height) > 1:
                raise ValueError("Tile proportions do not match its bounds")
            part = image.convert("RGB").resize((right-left, bottom-top), Image.Resampling.LANCZOS)
            canvas.paste(part, (left, top))
        tile["src"] = emit(folder, data, "jpg")
        pieces.append(tile)
    preview = io.BytesIO()
    canvas.save(preview, format="WEBP", quality=86, method=5)
    return {
        "id": photo["id"], "name": photo["name"], "tiles": pieces,
        "overview": {"src": emit(folder, preview.getvalue(), "webp"), "w": width, "h": height},
    }


def next_token(stream, buffer):
    """Skip only JSON whitespace, including across chunk boundaries."""
    while True:
        buffer = buffer.lstrip(" \t\r\n")
        if buffer:
            return buffer
        buffer = stream.read(READ_CHUNK)
        if not buffer:
            return ""


def reject_constant(_):
    # Python's JSON decoder also accepts NaN and infinities by default.
    raise ValueError("Invalid photo bounds")


def read_object(stream, buffer):
    """Find one complete object and let the JSON decoder validate its contents."""
    parts = []
    depth = 0
    quoted = escaped = False
    while buffer:
        # Scan only structural characters, so large base64 strings are skipped
        # in one pass instead of retrying the decoder on every partial string.
        start = 1 if escaped else 0
        escaped = False
        for match in OBJECT_TOKENS.finditer(buffer, start):
            char = match[0]
            if char == '"':
                quoted = not quoted
            elif quoted:
                escaped = char == "\\"
            elif char == "{":
                depth += 1
            elif char == "}":
                depth -= 1
                if depth == 0:
                    parts.append(buffer[:match.end()])
                    text = "".join(parts)
                    parts.clear()
                    try:
                        photo = json.loads(text, parse_constant=reject_constant)
                    except json.JSONDecodeError as error:
                        raise ValueError("Malformed photo list") from error
                    return photo, buffer[match.end():]
        parts.append(buffer)
        buffer = stream.read(READ_CHUNK)
    raise ValueError("Malformed photo list")


def read_dates(stream):
    """Yield the three distinct dates in input order without retaining previous tiles."""
    buffer = next_token(stream, "")
    if not buffer.startswith("["):
        raise ValueError("Expected a JSON array of photos")
    buffer = next_token(stream, buffer[1:])
    remaining = {"dec", "feb", "jan"}
    while True:
        if not buffer.startswith("{"):
            raise ValueError("Expected a photo object")
        photo, buffer = read_object(stream, buffer)
        date = photo.get("id")
        if not isinstance(date, str) or date not in remaining:
            raise ValueError("Expected the three distinct base photo dates")
        remaining.remove(date)
        yield photo
        del photo
        buffer = next_token(stream, buffer)
        if buffer.startswith("]"):
            break
        if not buffer.startswith(","):
            raise ValueError("Malformed photo list")
        buffer = next_token(stream, buffer[1:])
    if remaining:
        raise ValueError("Expected the three distinct base photo dates")
    if next_token(stream, buffer[1:]):
        raise ValueError("Unexpected trailing input after the photo list")


def prepare_from_file(source, output):
    """Validate all dates before writing, then convert one date at a time."""
    with source.open(encoding="utf-8") as stream:
        before = os.fstat(stream.fileno())

        def check_source():
            now = source.stat()
            if (
                not os.path.samestat(before, now)
                or before.st_size != now.st_size
                or before.st_mtime_ns != now.st_mtime_ns
                or before.st_ctime_ns != now.st_ctime_ns
            ):
                raise ValueError("The photo list changed while it was read")

        for photo in read_dates(stream):
            validate_layout(photo)
            del photo
        check_source()
        stream.seek(0)
        folder = output / "photos" / "base"
        folder.mkdir(parents=True, exist_ok=True)
        prepared = []
        for photo in read_dates(stream):
            prepared.append(prepare_one(photo, folder))
            del photo
        check_source()
        return prepared


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    source, output = map(Path, sys.argv[1:])
    if Path(__file__).resolve().parents[1] in (output.resolve(), *output.resolve().parents):
        raise SystemExit("Choose an output folder outside the source tree")
    if output.exists() and (not output.is_dir() or any(output.iterdir())):
        raise SystemExit("Use a new or empty output folder")
    manifest = prepare_from_file(source, output)
    with (output / "photos.json").open("x", encoding="utf-8") as file:
        json.dump(manifest, file, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        file.write("\n")
