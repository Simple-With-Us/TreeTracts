from copy import deepcopy
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from scripts.check_farm import BOUNDARY_LIMIT, MANIFEST_LIMIT, PackageError, boundary_file, check_farm


REPO = Path(__file__).resolve().parents[1]
EXAMPLE = REPO / "examples" / "meadow-bend"


class CheckFarmTests(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.scratch = Path(scratch.name)
        self.package = self.scratch / "package"
        shutil.copytree(EXAMPLE, self.package)
        self.manifest = self.package / "farm.json"
        self.farm = json.loads(self.manifest.read_text(encoding="utf-8"))

    def save_manifest(self, farm=None):
        self.manifest.write_text(
            json.dumps(self.farm if farm is None else farm),
            encoding="utf-8",
        )

    def test_committed_example_is_boundary_only(self):
        farm = check_farm(EXAMPLE)
        self.assertEqual(farm["slug"], "meadow-bend")
        self.assertEqual(len(farm["areas"]), 1)
        self.assertEqual(farm["layers"], [])
        self.assertEqual(farm["figures"], [])

    def test_dated_terrain_package_is_separate_from_boundary_only_farm(self):
        terrain = check_farm(REPO / "examples" / "stone-creek")
        self.assertNotEqual(terrain["farm_id"], self.farm["farm_id"])
        self.assertNotEqual(terrain["slug"], self.farm["slug"])
        layer, = terrain["layers"]
        self.assertEqual((layer["date"], layer["end_date"]), ("2024-02-28", "2024-03-01"))
        self.assertEqual(terrain["figures"], [])
        self.assertEqual(check_farm(EXAMPLE)["layers"], [])

    def test_layer_date_range_requires_ordered_calendar_dates(self):
        layer = {"kind": "outlines", "id": "outline", "file": "boundary.geojson", "title": "Outline"}
        for dates in (
            {},
            {"date": "2024-02-29"},
            {"date": "2024-02-29", "end_date": "2024-02-29"},
            {"date": "2024-12-31", "end_date": "2025-01-02"},
        ):
            with self.subTest(dates=dates):
                self.save_manifest({**self.farm, "layers": [{**layer, **dates}]})
                self.assertEqual(check_farm(self.package)["layers"], [{**layer, **dates}])
        for dates in (
            {"end_date": "2024-03-01"},
            {"date": "2024-02-29", "end_date": "2024-02-28"},
            {"date": "2024-02-29", "end_date": "2024-02-30"},
            {"date": "2024-02-29", "end_date": "20240301"},
            {"date": "2024-02-29", "end_date": None},
        ):
            with self.subTest(dates=dates):
                self.save_manifest({**self.farm, "layers": [{**layer, **dates}]})
                with self.assertRaisesRegex(PackageError, r"layers\[0\]\.end_date"):
                    check_farm(self.package)

    def test_layer_kinds_and_documented_figure(self):
        assets = self.package / "assets"
        assets.mkdir()
        (assets / "fixture.dat").write_text("Checker test data", encoding="utf-8")
        for kind in ("photo", "outlines", "points", "surface", "table"):
            self.farm["layers"].append({
                "id": f"test-{kind}",
                "kind": kind,
                "title": f"Test {kind}",
                "file": "assets/fixture.dat",
                "date": "2024-02-29",
                "legend": "Optional legend",
            })
        self.farm["figures"].append({
            "id": "test-height",
            "title": "Sample height",
            "value": 2.5,
            "unit": "meters",
            "source": "Unit test",
            "method": "Supplied test value",
        })
        self.save_manifest()

        self.assertEqual(check_farm(self.package), self.farm)

    def test_rejects_escaping_and_nonportable_paths(self):
        outside = self.scratch / "outside.geojson"
        shutil.copy(EXAMPLE / "boundary.geojson", outside)
        paths = (
            "../outside.geojson", str(outside), "maps/../../outside.geojson",
            r"..\outside.geojson", r"C:\outside.geojson",
            "https://example.test/shape.geojson", "maps//shape.geojson",
            "./boundary.geojson", "maps/%2e%2e/boundary.geojson",
            "nul.geojson", "boundary.geojson.",
        )
        for path in paths:
            with self.subTest(path=path):
                self.farm["areas"][0]["boundary"] = path
                self.save_manifest()
                with self.assertRaisesRegex(PackageError, "portable package-relative"):
                    check_farm(self.package)

    def test_requires_exact_spelling_of_each_component_on_disk(self):
        maps = self.package / "Maps"
        maps.mkdir()
        (maps / "Survey.csv").touch()
        for path in ("maps/Survey.csv", "Maps/survey.csv"):
            with self.subTest(path=path):
                self.farm["layers"] = [{"id": "survey", "kind": "table", "title": "Survey", "file": path}]
                self.save_manifest()
                with self.assertRaisesRegex(PackageError, "exact on-disk spelling"):
                    check_farm(self.package)

        # Rename through a third name so a case-insensitive filesystem also stores the new spelling.
        renamed = self.package / "temporary-manifest"
        self.manifest.rename(renamed)
        renamed.rename(self.package / "FARM.JSON")
        with self.assertRaisesRegex(PackageError, "farm.json.*exact on-disk spelling"):
            check_farm(self.package)

    def test_boundary_and_layer_cannot_reference_case_only_file_variants(self):
        alternate = self.package / "Boundary.geojson"
        if not alternate.exists():
            shutil.copy(self.package / "boundary.geojson", alternate)
        self.farm["layers"] = [
            {"id": "overlay", "kind": "outlines", "title": "Overlay", "file": alternate.name},
        ]
        self.save_manifest()
        with self.assertRaisesRegex(PackageError, "conflicting with referenced file"):
            check_farm(self.package)

    def test_directory_prefixes_share_a_spelling_across_areas_and_layers(self):
        maps = self.package / "Maps"
        maps.mkdir()
        shutil.copy(self.package / "boundary.geojson", maps)
        other = self.package / "maps"
        other.mkdir(exist_ok=True)
        (other / "survey.csv").touch()
        self.farm["areas"][0]["boundary"] = "Maps/boundary.geojson"
        self.farm["layers"] = [{"id": "survey", "kind": "table", "title": "Survey", "file": "maps/survey.csv"}]
        self.save_manifest()
        with self.assertRaisesRegex(PackageError, "conflicting with referenced directory"):
            check_farm(self.package)

    def test_a_directory_cannot_also_name_a_file(self):
        maps = self.package / "Maps"
        maps.mkdir()
        shutil.copy(self.package / "boundary.geojson", maps)
        self.farm["areas"][0]["boundary"] = "Maps/boundary.geojson"
        alternate = self.package / "maps"
        if not alternate.exists():
            alternate.touch()
        for name in ("maps", "Maps"):
            with self.subTest(name=name):
                self.farm["layers"] = [{"id": "survey", "kind": "table", "title": "Survey", "file": name}]
                self.save_manifest()
                with self.assertRaisesRegex(PackageError, "as a file, conflicting with referenced directory"):
                    check_farm(self.package)

        self.farm["areas"][0]["boundary"] = "boundary.geojson"
        self.farm["layers"][0]["file"] = "boundary.geojson/overlay.csv"
        self.save_manifest()
        with self.assertRaisesRegex(PackageError, "as a directory, conflicting with referenced file"):
            check_farm(self.package)

    def test_areas_and_layers_can_reuse_the_same_exact_path(self):
        folder = self.package / "Maps"
        folder.mkdir()
        shutil.copy(self.package / "boundary.geojson", folder)
        boundary = "Maps/boundary.geojson"
        self.farm["areas"][0]["boundary"] = boundary
        self.farm["areas"].append({**self.farm["areas"][0], "id": "second-area"})
        self.farm["layers"] = [{"id": "overlay", "kind": "outlines", "title": "Overlay", "file": boundary}]
        self.save_manifest()
        with patch("scripts.check_farm.boundary_file", wraps=boundary_file) as check:
            self.assertEqual(check_farm(self.package), self.farm)
            check.assert_called_once_with(self.package / boundary, "areas[0].boundary")

        # A previous invocation must never hide a changed asset.
        (self.package / boundary).write_text("{}", encoding="utf-8")
        with self.assertRaisesRegex(PackageError, "Polygon"):
            check_farm(self.package)

    def test_rejects_symlinked_reference_components(self):
        outside = self.scratch / "outside.geojson"
        shutil.copy(EXAMPLE / "boundary.geojson", outside)
        (self.package / "escape.geojson").symlink_to(outside)
        (self.package / "inside.geojson").symlink_to("boundary.geojson")
        (self.package / "outside-dir").symlink_to(self.scratch, target_is_directory=True)
        for path in ("escape.geojson", "inside.geojson", "outside-dir/outside.geojson"):
            with self.subTest(path=path):
                self.farm["areas"][0]["boundary"] = path
                self.save_manifest()
                with self.assertRaisesRegex(PackageError, "symbolic link"):
                    check_farm(self.package)

    def test_rejects_symlinked_manifest_and_root(self):
        outside = self.scratch / "settings.json"
        self.manifest.rename(outside)
        self.manifest.symlink_to(outside)
        with self.assertRaisesRegex(PackageError, "farm.json must not use a symbolic link"):
            check_farm(self.package)

        linked_root = self.scratch / "linked"
        linked_root.symlink_to(self.package, target_is_directory=True)
        with self.assertRaisesRegex(PackageError, "symbolic link at its root"):
            check_farm(linked_root)

    def test_rejects_missing_files_and_directories(self):
        (self.package / "assets").mkdir()
        for path in ("assets/absent.csv", "assets"):
            with self.subTest(path=path):
                self.farm["layers"] = [{
                    "id": "test-table",
                    "title": "Test Table",
                    "kind": "table",
                    "file": path,
                }]
                self.save_manifest()
                with self.assertRaisesRegex(PackageError, "layers.*does not name a regular file"):
                    check_farm(self.package)

    def test_rejects_invalid_manifest_fields(self):
        invalid_fields = (
            ("schema_version", True), ("schema_version", 2), ("farm_id", "Farm ID"),
            ("slug", "farm/map"), ("slug", "api"), ("revision", 0), ("revision", True),
            ("name", 123), ("area_term", ""), ("units", {"area": 4, "distance": "feet"}),
            ("areas", {}), ("areas", []), ("layers", {}), ("figures", None),
        )
        for key, value in invalid_fields:
            with self.subTest(key=key, value=value):
                self.save_manifest({**self.farm, key: value})
                with self.assertRaisesRegex(PackageError, key):
                    check_farm(self.package)

    def test_rejects_invalid_and_duplicate_record_ids(self):
        area = self.farm["areas"][0]
        for candidate in ("Sample Tract", "a..b", True):
            with self.subTest(candidate=candidate):
                farm = {**self.farm, "areas": [{**area, "id": candidate}]}
                self.save_manifest(farm)
                with self.assertRaisesRegex(PackageError, r"areas\[0\]\.id"):
                    check_farm(self.package)

        self.farm["areas"].append(deepcopy(area))
        self.save_manifest()
        with self.assertRaisesRegex(PackageError, "repeats ID"):
            check_farm(self.package)

        self.farm["areas"].pop()
        self.farm["layers"] = [{
            "id": area["id"],
            "title": "Duplicate ID",
            "kind": "outlines",
            "file": "boundary.geojson",
        }]
        self.save_manifest()
        with self.assertRaisesRegex(PackageError, "repeats ID"):
            check_farm(self.package)

    def test_rejects_invalid_layer_and_figure_fields(self):
        layer = {
            "id": "test-outlines", "title": "Test Outlines",
            "kind": "outlines", "file": "boundary.geojson",
        }
        figure = {
            "id": "test-height", "title": "Test Height", "value": 2.5,
            "unit": "meters", "source": "Unit test", "method": "Supplied test value",
        }
        for collection, record, key, value in (
            ("layers", layer, "kind", "model"),
            ("layers", layer, "date", "2024-02-30"),
            ("layers", layer, "date", "20240229"),
            ("layers", layer, "legend", []),
            ("figures", figure, "value", True),
            ("figures", figure, "value", "2.5"),
            ("figures", figure, "source", ""),
            ("figures", figure, "method", None),
        ):
            with self.subTest(collection=collection, key=key, value=value):
                self.save_manifest({**self.farm, collection: [{**record, key: value}]})
                with self.assertRaisesRegex(PackageError, key):
                    check_farm(self.package)

        del figure["source"]
        self.save_manifest({**self.farm, "figures": [figure]})
        with self.assertRaisesRegex(PackageError, "missing source"):
            check_farm(self.package)

    def test_accepts_multipolygon_feature_collection(self):
        path = self.package / "boundary.geojson"
        feature = json.loads(path.read_text(encoding="utf-8"))
        polygon = feature["geometry"]["coordinates"]
        feature["geometry"] = {"type": "MultiPolygon", "coordinates": [polygon]}
        path.write_text(
            json.dumps({"type": "FeatureCollection", "features": [feature]}),
            encoding="utf-8",
        )
        self.assertEqual(check_farm(self.package), self.farm)

    def test_rejects_invalid_boundary_geometries(self):
        path = self.package / "boundary.geojson"
        polygon = json.loads(path.read_text(encoding="utf-8"))["geometry"]
        ring = polygon["coordinates"][0]
        for value, error in (
            ({"type": "Point", "coordinates": [0, 0]}, "Polygon"),
            ({"type": "FeatureCollection", "features": []}, "at least 1"),
            ({**polygon, "coordinates": [ring[:-1]]}, "closed"),
            ({**polygon, "coordinates": [[ring[0], [1, 200], *ring[2:]]]}, "out of range"),
            ({**polygon, "coordinates": [[ring[0], [True, 1], *ring[2:]]]}, "finite"),
            ({**polygon, "crs": {"name": "local"}}, "WGS 84"),
        ):
            with self.subTest(value=value):
                path.write_text(json.dumps(value), encoding="utf-8")
                with self.assertRaisesRegex(PackageError, error):
                    check_farm(self.package)

    def test_rejects_duplicate_json_keys_and_nonstandard_numbers(self):
        for value, error in (
            ('{"revision": 1, "revision": 2}', "duplicate JSON key"),
            ('{"revision": NaN}', "not valid JSON"),
        ):
            with self.subTest(value=value):
                self.manifest.write_text(value, encoding="utf-8")
                with self.assertRaisesRegex(PackageError, error):
                    check_farm(self.package)

    def test_json_read_limits_apply_to_bytes_before_decoding(self):
        for path, limit in (
            (self.manifest, MANIFEST_LIMIT),
            (self.package / "boundary.geojson", BOUNDARY_LIMIT),
        ):
            with self.subTest(path=path):
                original = path.read_bytes()
                path.write_bytes(original.ljust(limit, b" "))
                self.assertEqual(check_farm(self.package), self.farm)
                with path.open("ab") as stream:
                    stream.write(b"\xff")
                with self.assertRaisesRegex(PackageError, f"exceeds the {limit}-byte limit"):
                    check_farm(self.package)
                path.write_bytes(original)

    def test_cli_escapes_control_characters_in_names_and_errors(self):
        command = [sys.executable, "-X", "utf8", str(REPO / "scripts" / "check_farm.py"), str(self.package)]
        self.farm["name"] = "Café\r\n\x1b[2J\u202e\u2028"
        self.save_manifest()
        result = subprocess.run(command, cwd=self.scratch, capture_output=True, encoding="utf-8")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, r"Valid farm package: Café\r\n\x1b[2J\u202e\u2028 (meadow-bend, revision 1)" + "\n")
        self.assertEqual(check_farm(self.package)["name"], self.farm["name"])

        self.farm["unknown\n\x1b[2J"] = False
        self.save_manifest()
        result = subprocess.run(command, cwd=self.scratch, capture_output=True, encoding="utf-8")
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.stdout, "")
        self.assertEqual(len(result.stderr.splitlines()), 1)
        self.assertIn(r"unknown\n\x1b[2J", result.stderr)

    def test_cli_status_and_output(self):
        command = [sys.executable, str(REPO / "scripts" / "check_farm.py"), str(self.package)]
        result = subprocess.run(command, cwd=self.scratch, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("meadow-bend, revision 1", result.stdout)
        self.assertEqual(result.stderr, "")

        self.farm["revision"] = -1
        self.save_manifest()
        result = subprocess.run(command, cwd=self.scratch, capture_output=True, text=True)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.stdout, "")
        self.assertIn("revision must be a positive integer", result.stderr)


if __name__ == "__main__":
    unittest.main()
