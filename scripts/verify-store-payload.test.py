"""Exercise the read-only image checks with file stand-ins, without packaging."""

from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from unittest import TestCase, main
from xml.etree import ElementTree
import json
import runpy


script = Path(__file__).with_name("verify-store-payload.py")
verify = runpy.run_path(str(script))
root = script.parent.parent


class ArtworkTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.inputs = verify["read_icon_inputs"]()

    def setUp(self):
        self.files = {}
        for name in self.inputs["hashes"]:
            asset = name.startswith("assets/")
            source = root / "build" / ("appx" if asset else "") / Path(name).name
            self.files[name.casefold()] = source.read_bytes()
        for name in ("[content_types].xml", "appxmanifest.xml", "appxblockmap.xml", "resources.pri",
                     "resources.scale-200.pri"):
            self.files[name] = b"fixture"
        self.asar({"node_modules": {"files": {"favicon.ico": {}}}})

    def asar(self, files):
        data = json.dumps({"files": files}).encode()
        self.files["app/resources/app.asar"] = bytes(12) + len(data).to_bytes(4, "little") + data

    def check(self):
        entries = {name: SimpleNamespace(file_size=len(data), data=data) for name, data in self.files.items()}
        archive = SimpleNamespace(open=lambda entry: BytesIO(entry.data))
        verify["verify_icons"](archive, entries, self.inputs)

    def test_required_files_and_exclusions(self):
        self.check()
        for path in ("assets/square44x44logo.targetsize-16_altform-unplated.png",
                     "app/resources/icons/tray-light.ico", "resources.pri"):
            original = self.files.pop(path)
            with self.assertRaises(ValueError):
                self.check()
            self.files[path] = b""
            with self.assertRaises(ValueError):
                self.check()
            self.files[path] = original
        for path in ("app/resources/assets/icon.ico", "assets/bugpocket-store-logo-300.png"):
            self.files[path] = b"excluded"
            with self.assertRaisesRegex(ValueError, "Excluded icon"):
                self.check()
            del self.files[path]
        self.asar({"out": {"files": {"favicon.png": {}}}})
        with self.assertRaisesRegex(ValueError, "favicon.png"):
            self.check()

    def test_manifest_must_reference_base_names(self):
        xml = """<Package><Properties><Logo>assets/StoreLogo.png</Logo></Properties>
            <Applications><Application><VisualElements Square44x44Logo="assets/Square44x44Logo.png"
            Square150x150Logo="assets/Square150x150Logo.png">
            <DefaultTile Wide310x150Logo="assets/Wide310x150Logo.png" />
            </VisualElements></Application></Applications></Package>"""
        verify["verify_logo_references"](ElementTree.fromstring(xml))
        with self.assertRaisesRegex(ValueError, "Square44x44Logo"):
            verify["verify_logo_references"](ElementTree.fromstring(
                xml.replace("Square44x44Logo.png", "Square44x44Logo.scale-100.png")))


if __name__ == "__main__":
    main()
