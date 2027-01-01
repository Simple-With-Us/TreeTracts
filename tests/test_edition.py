import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

FARM = Path(__file__).resolve().parents[1] / "farm"
spec = importlib.util.spec_from_file_location("edition", FARM / "edition.py")
edition = importlib.util.module_from_spec(spec)
spec.loader.exec_module(edition)


def run(script, *args):
    return subprocess.run([sys.executable, "-B", str(FARM / script), *map(str, args)], capture_output=True, text=True)


class EditionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.folder.cleanup)
        cls.root = Path(cls.folder.name)
        packed = run("pack.py", cls.root / "packed")
        if packed.returncode:
            raise AssertionError(packed.stderr)
        made = run("edition.py", cls.root / "packed", cls.root / "index.html")
        if made.returncode:
            raise AssertionError(made.stderr)
        cls.page = (cls.root / "index.html").read_text(encoding="utf-8")

    def test_the_page_carries_its_data_and_script(self):
        before, rest = self.page.split("<script>window.FARM_DATA=")
        data, script = rest.split("</script>\n<script>\n", 1)
        packed = (self.root / "packed" / "farm-data.js").read_text(encoding="utf-8")
        self.assertEqual(json.loads(data), json.loads(packed.strip()[len("window.FARM_DATA="):].removesuffix(";")))
        self.assertEqual(script, (FARM / "farm.js").read_text(encoding="utf-8") + "</script>\n</body>\n</html>\n")
        self.assertNotIn("farm-data.js\"", self.page)
        self.assertEqual(before.count("event.persisted"), 1)
        for link in ("squares.html", "water.html", "health-report.pdf"):
            self.assertIn(f'href="{link}"', before)

    def test_the_build_names_the_same_data_as_the_downloads(self):
        index = json.loads((self.root / "packed" / "exports" / "index.json").read_text(encoding="utf-8"))
        self.assertIn(f'"build":"{index["build"]}"', self.page)

    def test_the_same_source_gives_the_same_page(self):
        again = self.root / "again.html"
        self.assertEqual(run("edition.py", self.root / "packed", again).returncode, 0)
        self.assertEqual(again.read_text(encoding="utf-8"), self.page)

    def test_an_existing_page_stays(self):
        kept = self.root / "kept.html"
        kept.write_text("kept", encoding="utf-8")
        self.assertNotEqual(run("edition.py", self.root / "packed", kept).returncode, 0)
        self.assertEqual(kept.read_text(encoding="utf-8"), "kept")

    def test_a_changed_source_page_stops_the_build(self):
        shell = (FARM / "index.html").read_text(encoding="utf-8")
        data, script = 'window.FARM_DATA={"build":"x"};\n', '"use strict";\n'
        edition.page(shell, data, script)
        for broken in (
            (shell.replace(edition.PANE, ""), data, script),
            (shell.replace(edition.DATA, edition.DATA * 2), data, script),
            (shell, "window.OTHER={};", script),
            (shell, data, 'x="</script>";'),
        ):
            with self.assertRaises(SystemExit):
                edition.page(*broken)


if __name__ == "__main__":
    unittest.main()
