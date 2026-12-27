from copy import deepcopy
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from scripts.check_farm import PackageError, check_farm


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
