"""Inspect an unsigned Store v1 x64 AppX without unpacking or installing it."""

import argparse
import hashlib
import json
from pathlib import Path
from urllib.parse import unquote
from xml.etree import ElementTree
from zipfile import ZipFile


# Both Electron releases have the same 73 ZIP entries. Keep the Store file counts
# after excluding D3DCompiler and check the retained bytes against the 45.6.1 ZIP.
APP_FILES = 288
PACKAGE_FILES = 295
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
