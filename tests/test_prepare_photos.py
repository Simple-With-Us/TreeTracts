"""Exercise the optional photo preparation process on synthetic color tiles."""
import base64
import copy
import hashlib
import importlib.util
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
import weakref
from pathlib import Path
from unittest import mock


def pillow_skip_reason(error):
    """Skip a failed Pillow import while preserving unrelated import errors."""
    name = getattr(error, "name", "")
    if name and not (name == "PIL" or name.startswith("PIL.")):
        return None
    return "Photo tests require Pillow"


try:
    from PIL import Image, features
    if not features.check("webp"):
        raise unittest.SkipTest("Photo tests require Pillow with WebP support")
except (ImportError, OSError) as error:
    reason = pillow_skip_reason(error)
    if reason is None:
        raise
    raise unittest.SkipTest(reason) from error


TOOL = Path(__file__).resolve().parents[1] / "farm" / "prepare_photos.py"
spec = importlib.util.spec_from_file_location("prepare_photos", TOOL)
preparer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(preparer)

# Preserve the user site and PYTHONPATH that supplied Pillow to the parent.
PYTHON_FLAGS = ("-B",)


def solid(color, **options):
    source = io.BytesIO()
    Image.new("RGB", (252, 470), color).save(source, "JPEG", **options)
    return base64.b64encode(source.getvalue()).decode("ascii")


class PillowGuard(unittest.TestCase):
    def test_missing_package_is_skipped(self):
        error = ModuleNotFoundError("No module named 'PIL'", name="PIL")
        self.assertIsNotNone(pillow_skip_reason(error))

    def test_missing_binary_is_skipped(self):
        error = ModuleNotFoundError("No module named 'PIL._imaging'", name="PIL._imaging")
        self.assertIsNotNone(pillow_skip_reason(error))

    def test_unrelated_import_error_is_not_skipped(self):
        error = ModuleNotFoundError("No module named 'numpy'", name="numpy")
        self.assertIsNone(pillow_skip_reason(error))

    def test_shared_library_error_is_skipped(self):
        self.assertIsNotNone(pillow_skip_reason(ImportError("libjpeg.so.2 not found")))
        self.assertIsNotNone(pillow_skip_reason(OSError("cannot load shared object")))


class ChildInterpreter(unittest.TestCase):
    def test_child_keeps_pythonpath(self):
        with tempfile.TemporaryDirectory() as path:
            marker = Path(path) / "photo_path_check.py"
            marker.write_text("available = True", encoding="utf-8")
            result = subprocess.run(
                [sys.executable, *PYTHON_FLAGS, "-c", "import photo_path_check"],
                env={**os.environ, "PYTHONPATH": path}, capture_output=True, text=True,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertFalse((Path(path) / "__pycache__").exists())


class PhotoPreparation(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.output = self.root / "built"
        left, right = solid("red"), solid("blue")
        self.photos = [
            {"id": day, "name": day, "tiles": [
                {"x": 0, "y": 0, "w": 1008, "h": 1880, "d": left},
                {"x": 1008, "y": 0, "w": 1008, "h": 1880, "d": right}
            ]} for day in ("dec", "feb", "jan")
        ]

    def run_source(self, text):
        source = self.root / "images.json"
        source.write_text(text, encoding="utf-8")
        return subprocess.run(
            [sys.executable, *PYTHON_FLAGS, str(TOOL), str(source), str(self.output)],
            text=True, capture_output=True, check=False,
        )

    def build(self):
        return self.run_source(json.dumps(self.photos))

    def assert_rejected(self, reason):
        result = self.build()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(reason, result.stderr)
        self.assertFalse((self.output / "photos.json").exists())

    def test_exact_pieces_shared_across_three_dates(self):
        result = self.build()
        self.assertEqual(result.returncode, 0, result.stderr)
        manifest = self.output / "photos.json"
        raw = manifest.read_bytes()
        new = json.loads(raw)
        self.assertEqual([p["id"] for p in new], ["dec", "feb", "jan"])
        self.assertEqual(len(list((self.output / "photos/base").iterdir())), 3)
        for old, entry in zip(self.photos, new):
            self.assertEqual(len(entry["tiles"]), 2)
            for original, tile in zip(old["tiles"], entry["tiles"]):
                data = base64.b64decode(original["d"])
                self.assertEqual(tile["src"], f"photos/base/{hashlib.sha256(data).hexdigest()}.jpg")
                self.assertEqual((self.output / tile["src"]).read_bytes(), data)
                self.assertNotIn("d", tile)
                self.assertEqual([tile[k] for k in "xywh"], [original[k] for k in "xywh"])
            with Image.open(self.output / entry["overview"]["src"]) as image:
                self.assertEqual(image.width, 1600)
                self.assertGreater(image.getpixel((795, 25))[0], 220)
                self.assertGreater(image.getpixel((805, 25))[2], 220)
                # Chroma subsampling blends neighboring colors at the seam.
                for x, channel in ((799, 0), (800, 2)):
                    color = image.getpixel((x, 25))
                    self.assertGreater(color[channel], color[2 - channel])
        self.assertNotEqual(self.build().returncode, 0)
        self.assertEqual(manifest.read_bytes(), raw)

    def test_duplicate_date_writes_nothing(self):
        self.photos[0]["id"] = "feb"
        self.assert_rejected("distinct base photo dates")
        self.assertFalse((self.output / "photos").exists())

    def test_output_must_be_outside_checkout(self):
        self.output = TOOL.parent
        result = self.build()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("outside the source tree", result.stderr)

    def test_link_to_checkout_is_rejected(self):
        try:
            self.output.symlink_to(TOOL.parent, target_is_directory=True)
        except (NotImplementedError, OSError) as exc:
            self.skipTest(f"Directory symlinks unavailable: {exc}")
        result = self.build()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("outside the source tree", result.stderr)

    def test_overlap(self):
        self.photos[0]["tiles"][0]["w"] += 2
        self.assert_rejected("Overlapping tiles")

    def test_missing_strip(self):
        self.photos[0]["tiles"][0]["w"] -= 2
        self.assert_rejected("missing tiles")

    def test_outside_frame(self):
        self.photos[0]["tiles"][0]["y"] = -1
        self.assert_rejected("Invalid tile size or origin")

    def test_invalid_bounds(self):
        self.photos[0]["tiles"][0]["x"] = float("nan")
        self.assert_rejected("Invalid photo bounds")

    def test_huge_coordinate_is_rejected(self):
        self.photos[0]["tiles"][0]["x"] = 10 ** 400
        self.assert_rejected("Invalid photo bounds")

    def test_huge_coordinate_with_a_float_is_rejected(self):
        self.photos[0]["tiles"][0]["x"] = 10 ** 400
        self.photos[0]["tiles"][0]["w"] = 1008.5
        self.assert_rejected("Invalid photo bounds")

    def test_invalid_coordinate_types(self):
        for value in (True, False, None, "0", float("inf"), 10 ** 400, -(10 ** 400)):
            self.assertFalse(preparer.valid_number(value))

    def test_float_coordinates_are_accepted(self):
        for tile in self.photos[0]["tiles"]:
            for key in ("x", "y", "w", "h"):
                tile[key] = float(tile[key])
        result = self.build()
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_malformed_input_is_rejected(self):
        result = self.run_source('[{"id": "dec",}]')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Malformed photo list", result.stderr)

    def test_trailing_input_is_rejected(self):
        result = self.run_source(json.dumps(self.photos) + " trailing")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Unexpected trailing input", result.stderr)

    def test_strict_array_syntax_before_output(self):
        dates = [json.dumps(photo) for photo in self.photos]
        joined = ",".join(dates)
        for invalid in (
            "[," + joined + "]", "[" + joined + ",]", "[" + ",,".join(dates) + "]",
            "[" + "".join(dates) + "]", "[" + joined + "]\u00a0", "[" + joined,
            joined, "[null]", "[]", "[" + joined + ",{}]", "[" + dates[0] + "]",
            " [" + joined + "] []", '[{"id": []}]', '[{"id": NaN}]',
        ):
            with self.subTest(prefix=invalid[:12]):
                result = self.run_source(invalid)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("ValueError", result.stderr)
                self.assertFalse(self.output.exists())

    def test_streaming_boundaries_and_escaped_strings(self):
        self.photos[0]["name"] = 'Quoted "}, {", backslash \\, braces { }, and café'
        self.photos[1]["nested"] = [{"more": ['\\"', "}", "\t", "{"]}]
        text = " \n[" + " \t,\r\n".join(
            json.dumps(photo, ensure_ascii=False) for photo in self.photos
        ) + "]\r\n"
        for chunk in (1, 2, 7, 63, 65536):
            with self.subTest(chunk=chunk), mock.patch.object(preparer, "READ_CHUNK", chunk):
                self.assertEqual(list(preparer.read_dates(io.StringIO(text))), self.photos)

    def test_previous_date_is_released_before_decoding_next(self):
        class Photo(dict):
            pass

        original = preparer.read_object
        references = []

        def track(stream, buffer):
            self.assertFalse(any(ref() is not None for ref in references))
            photo, remainder = original(stream, buffer)
            wrapped = Photo(photo)
            references.append(weakref.ref(wrapped))
            return wrapped, remainder

        source = self.root / "source.json"
        source.write_text(json.dumps(self.photos), encoding="utf-8")
        with mock.patch.object(preparer, "read_object", track):
            manifest = preparer.prepare_from_file(source, self.output)
        self.assertEqual(len(references), 6)
        self.assertEqual([entry["id"] for entry in manifest], ["dec", "feb", "jan"])
        self.assertTrue(all(ref() is None for ref in references))

    def test_replaced_source_is_rejected_before_output(self):
        source = self.root / "source.json"
        source.write_text(json.dumps(self.photos), encoding="utf-8")
        original = preparer.read_dates

        def replace_after_validation(stream):
            yield from original(stream)
            other = self.root / "replacement.json"
            other.write_bytes(source.read_bytes())
            other.replace(source)

        with mock.patch.object(preparer, "read_dates", replace_after_validation):
            with self.assertRaisesRegex(ValueError, "changed while it was read"):
                preparer.prepare_from_file(source, self.output)
        self.assertFalse(self.output.exists())

    def test_invalid_image(self):
        self.photos[0]["tiles"][0]["d"] = "bm90IGEgcGhvdG8="
        self.assert_rejected("cannot identify image")

    def test_structure_checked_before_any_output(self):
        for index in (0, 1, 2):
            for field in ("name", "tiles", "x", "y", "w", "h", "d"):
                with self.subTest(index=index, missing=field):
                    photos = copy.deepcopy(self.photos)
                    photo = photos[index]
                    obj = photo if field in ("name", "tiles") else photo["tiles"][-1]
                    del obj[field]
                    source = self.root / "source.json"
                    source.write_text(json.dumps(photos), encoding="utf-8")
                    with self.assertRaises(ValueError):
                        preparer.prepare_from_file(source, self.output)
                    self.assertFalse(self.output.exists())

    def test_bad_layout_on_last_date_never_creates_output(self):
        for field, value in (
            ("name", None), ("name", " "), ("tiles", {}), ("tiles", [None]),
            ("d", None), ("d", ""), ("x", 10 ** 400), ("x", 1007), ("w", -1),
        ):
            with self.subTest(field=field, value=value):
                photos = copy.deepcopy(self.photos)
                last = photos[-1]
                obj = last if field in ("name", "tiles") else last["tiles"][-1]
                obj[field] = value
                result = self.run_source(json.dumps(photos))
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("ValueError", result.stderr)
                self.assertNotIn("KeyError", result.stderr)
                self.assertFalse(self.output.exists())

    def test_raw_jpeg_metadata_markers(self):
        jpeg = base64.b64decode(self.photos[0]["tiles"][0]["d"])
        self.assertTrue(jpeg.startswith(b"\xff\xd8"))
        for index, (marker, payload) in enumerate((
            (b"\xff\xe1", b"http://ns.adobe.com/xap/1.0/\0<xmpmeta>private</xmpmeta>"),
            (b"\xff\xe1", b"http://ns.adobe.com/xmp/extension/\0" + b"A" * 32 + b"\0" * 8),
            (b"\xff\xfe", b"Private JPEG comment"),
        )):
            with self.subTest(payload=payload):
                segment = marker + (len(payload) + 2).to_bytes(2, "big") + payload
                tagged = jpeg[:2] + segment + jpeg[2:]
                with Image.open(io.BytesIO(tagged), formats=["JPEG"]) as image:
                    image.info.pop("xmp", None)
                    image.info.pop("comment", None)
                    self.assertIn(("COM" if marker == b"\xff\xfe" else "APP1", payload),
                                  image.applist)
                    self.assertTrue(preparer.has_private_metadata(image))
                self.output = self.root / f"reject-{index}"
                self.photos[0]["tiles"][0]["d"] = base64.b64encode(tagged).decode("ascii")
                self.assert_rejected("Unexpected metadata")
                self.assertFalse(list(self.output.rglob("*.jpg")))

    def test_private_metadata(self):
        exif = Image.Exif()
        exif[0x010E] = "Synthetic example"
        self.photos[0]["tiles"][0]["d"] = solid("red", exif=exif)
        self.assert_rejected("Unexpected metadata")


if __name__ == "__main__":
    unittest.main()
