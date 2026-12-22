"""Compare uncompressed ZIP entries before and after signing the VM copy."""
import sys
from zipfile import ZipFile

ADDED = {"AppxMetadata/CodeIntegrity.cat", "AppxSignature.p7x"}
CHANGED = {"[Content_Types].xml"}


def unique_names(archive):
    names = set(archive.namelist())
    if len(names) != len(archive.infolist()):
        raise SystemExit(f"Duplicate ZIP entries in {archive.filename}")
    return names


def same_bytes(original, signed, name):
    with original.open(name) as left, signed.open(name) as right:
        while True:
            chunk = left.read(1024 * 1024)
            if chunk != right.read(1024 * 1024):
                return False
            if not chunk:
                return True


def compare(unsigned_path, signed_path):
    with ZipFile(unsigned_path) as original, ZipFile(signed_path) as signed:
        before, after = unique_names(original), unique_names(signed)
        added, missing = after - before, before - after
        changed = {name for name in before & after if not same_bytes(original, signed, name)}
        if added != ADDED or missing or changed != CHANGED:
            raise SystemExit(
                f"Unexpected VM copy differences: added={sorted(added)}, "
                f"missing={sorted(missing)}, changed={sorted(changed)}"
            )


if __name__ == "__main__":
    compare(*sys.argv[1:])
