"""Inspect an unsigned Store v1 x64 AppX without unpacking or installing it."""

import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path
from urllib.parse import unquote
from xml.etree import ElementTree
from zipfile import ZipFile


# The former app/resources/assets/icon.ico is replaced by three ICO files.
# Outside app/ the exact asset and metadata names are checked below.
APP_FILES = 288 - 1 + 3
CHROMIUM_SHA256 = "18dafa1588a758ede0cd0026f2878c8d613a88b99f05930816307b4ec340228e"
ELECTRON_NOTICE_SHA256 = "5154e165bd6c2cc0cfbcd8916498c7abab0497923bafcd5cb07673fe8480087d"
RETAINED_HASHES = {
    "app/dxcompiler.dll": "c1b8c03905d2921d91baf7ee84c44195b84b9fc09ee7d1391934dd19d34c1d5c",
    "app/LICENSES.chromium.html": CHROMIUM_SHA256,
    "app/resources/notices/electron/LICENSES.chromium.html": CHROMIUM_SHA256,
    "app/LICENSE.electron.txt": ELECTRON_NOTICE_SHA256,
    "app/resources/notices/electron/LICENSE.electron.txt": ELECTRON_NOTICE_SHA256,
    "app/resources/notices/THIRD_PARTY_NOTICES.provisional.txt":
        "61e58b564c55fec6f0f1b338554bbad8255f961fcc0bc4399f57ffbcc6c881a0",
}


def digest(stream):
    result = hashlib.sha256()
    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
        result.update(chunk)
    return result.hexdigest()


def read_icon_inputs():
    # The same built-in-only Node check used by --verify-staged validates the
    # source PNG dimensions, embedded ICO frames and upload-only artwork.
    script = Path(__file__).with_name("icon-assets.cjs")
    return json.loads(subprocess.check_output(["node", str(script)]))


def verify_icons(archive, files, inputs):
    expected = {name.casefold(): digest for name, digest in inputs["hashes"].items()}
    forbidden = set(inputs["forbidden"])
    for path in files:
        if path.rsplit("/", 1)[-1] in forbidden and path not in expected:
            raise ValueError(f"Excluded icon in Store payload: {path}")
    for name, sha256 in expected.items():
        if name not in files:
            raise ValueError(f"Missing packaged icon: {name}")
        with archive.open(files[name]) as stream:
            if digest(stream) != sha256:
                raise ValueError(f"Packaged icon differs from verified input: {name}")

    # Favicons were previously included inside the renderer archive.
    def check_index(entries):
        for name, entry in entries.items():
            if "files" in entry:
                check_index(entry["files"])
            elif name.casefold() in forbidden:
                raise ValueError(f"Excluded icon in app.asar: {name}")

    with archive.open(files["app/resources/app.asar"]) as stream:
        length = int.from_bytes(stream.read(16)[12:16], "little")
        if not 0 < length <= 16 * 1024 * 1024:
            raise ValueError("Invalid app.asar file index")
        application = json.loads(stream.read(length))["files"]
        application.pop("node_modules", None)  # Dependencies ship their own unrelated favicons.
        check_index(application)

    # Builder can split out per-scale indexes in addition to resources.pri.
    required = {"[content_types].xml", "appxmanifest.xml", "appxblockmap.xml", "resources.pri"}
    required.update(path for path in expected if path.startswith("assets/"))
    outside_app = {path for path in files if not path.startswith("app/")}
    extra = outside_app - required
    if required - outside_app or any(not re.fullmatch(r"resources\.scale-(100|125|150|200|400)\.pri", name)
                                    for name in extra):
        raise ValueError(f"Unexpected Store files or missing resources: {outside_app ^ required}")
    for name in extra | {"resources.pri"}:
        if not files[name].file_size:
            raise ValueError(f"Empty resource index: {name}")


def verify_logo_references(manifest):
    visual = manifest.find("{*}Applications/{*}Application/{*}VisualElements")
    tile = visual.find("{*}DefaultTile") if visual is not None else None
    if visual is None or tile is None:
        raise ValueError("Missing visual elements or default tile")
    logos = {
        "StoreLogo": manifest.findtext("{*}Properties/{*}Logo"),
        "Square44x44Logo": visual.get("Square44x44Logo"),
        "Square150x150Logo": visual.get("Square150x150Logo"),
        "Wide310x150Logo": tile.get("Wide310x150Logo"),
    }
    for name, reference in logos.items():
        if not reference or reference.replace("\\", "/").casefold() != f"assets/{name}.png".casefold():
            raise ValueError(f"Invalid manifest reference for {name}: {reference}")


def inspect(package):
    with ZipFile(package) as archive:
        files = {}
        for info in archive.infolist():
            if info.is_dir():
                continue
            name = unquote(info.filename).replace("\\", "/")
            if name.rsplit("/", 1)[-1].casefold() == "d3dcompiler_47.dll":
                raise ValueError(f"Excluded Store DLL present: {name}")
            if name.casefold() in files:
                raise ValueError(f"Duplicate app package file: {name}")
            files[name.casefold()] = info

        app_files = sum(name.startswith("app/") for name in files)
        if app_files != APP_FILES:
            raise ValueError(f"Expected {APP_FILES} app files, found {app_files}")
        verify_icons(archive, files, read_icon_inputs())
        for name, expected in RETAINED_HASHES.items():
            with archive.open(files[name.casefold()]) as stream:
                if digest(stream) != expected:
                    raise ValueError(f"Store payload hash mismatch: {name}")
        manifest = ElementTree.fromstring(archive.read(files["appxmanifest.xml"]))
        verify_logo_references(manifest)
        families = manifest.findall("{*}Dependencies/{*}TargetDeviceFamily")
        if len(families) != 1 or (families[0].get("MinVersion"), families[0].get("MaxVersionTested")) != (
                "10.0.19045.0", "10.0.26300.0"):
            raise ValueError("Unexpected AppX target device family versions")

    with package.open("rb") as stream:
        return {"filename": package.name, "bytes": package.stat().st_size, "sha256": digest(stream),
                "files": len(files), "appFiles": app_files, "d3dcompiler_47.dll": "absent"}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("appx", type=Path)
    print(json.dumps(inspect(parser.parse_args().appx), indent=2))
