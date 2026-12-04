"""Inspect an unsigned Store v1 x64 AppX without unpacking or installing it."""

import argparse
import hashlib
import json
from pathlib import Path
from urllib.parse import unquote
from xml.etree import ElementTree
from zipfile import ZipFile


# The 27 November EXA-51 package contained 289 app files / 296 ZIP entries.
# EXA-150 removes Electron's D3DCompiler. DXCompiler and notice bytes carry forward.
APP_FILES = 288
PACKAGE_FILES = 295
CHROMIUM_SHA256 = "7dac8267ac6da8d959cfe88f5f055b18a397f10230380b5329125e167bf5639b"
ELECTRON_NOTICE_SHA256 = "5154e165bd6c2cc0cfbcd8916498c7abab0497923bafcd5cb07673fe8480087d"
RETAINED_HASHES = {
    "app/dxcompiler.dll": "d4dc0f6bd47938e86f0e1b8006236e18393532702ee9e48cffce09c83872692a",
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
        if app_files != APP_FILES or len(files) != PACKAGE_FILES:
            raise ValueError(f"Expected {APP_FILES} app / {PACKAGE_FILES} total files, "
                             f"found {app_files} / {len(files)}")
        for name, expected in RETAINED_HASHES.items():
            with archive.open(files[name.casefold()]) as stream:
                if digest(stream) != expected:
                    raise ValueError(f"Store payload hash mismatch: {name}")
        manifest = ElementTree.fromstring(archive.read(files["appxmanifest.xml"]))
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
