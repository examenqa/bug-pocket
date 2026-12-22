"""Run from the QA build directory after the staged verification."""
import subprocess, sys
if subprocess.check_output(["whoami.exe"], text=True).strip().lower() != "amigo\\bugpocketqa":
    raise SystemExit("QA only")
import hashlib, html, json, re, runpy
from pathlib import Path
from zipfile import ZipFile
from urllib.parse import unquote
from xml.etree import ElementTree as ET

def require(ok, what):
    if not ok:
        raise ValueError(what)

def sha(data):
    return hashlib.sha256(data).hexdigest()

def startup(xml):
    nodes = xml.findall(".//{*}Extension[@Category='windows.startupTask']")
    require(len(nodes) == 1, "Startup extension count")
    ext = nodes[0]
    task = ext.findall("{*}StartupTask")
    require(len(task) == 1 and len(xml.findall(".//{*}StartupTask")) == 1, "Startup task count")
    return ext.attrib, task[0].attrib

def walk(files, prefix=""):
    for name, item in files.items():
        path = prefix + name
        if "files" in item:
            yield from walk(item["files"], path + "/")
        else:
            yield path, item

def index(stream):
    size = int.from_bytes(stream.read(16)[12:16], "little")
    require(0 < size <= 16 * 1024 * 1024, "Invalid ASAR header")
    return dict(walk(json.loads(stream.read(size))["files"]))

def report_exclusions(baseline, current, evidence):
    # Compare logical file sizes with the rejected QA stage, excluding compression and ASAR headers.
    with (baseline / "app.asar").open("rb") as stream:
        old = index(stream)
    dev = re.compile(r"(?:\.(?:ts|tsbuildinfo|gypi?)|/tsconfig[^/]*\.json)$", re.I)
    deps = {name for name in old if name.startswith("node_modules/")}
    removed = deps - current.keys()
    expected = {name for name in deps if dev.search(name)}
    require(removed == expected, f"Unexpected dependency difference: {sorted(removed ^ expected)}")
    sizes = {name: old[name]["size"] for name in sorted(removed)}
    sizes["resources/default_app.asar"] = (baseline / "default_app.asar").stat().st_size
    note = f"Excluded {len(sizes)} files, {sum(sizes.values()):,} uncompressed bytes relative to {baseline}"
    (evidence / "exclusions.txt").write_text(note + "\n" + "\n".join(
        f"{size}\t{name}" for name, size in sizes.items()), encoding="utf8")
    print(note)

package, stage, previous, evidence, baseline = map(Path, sys.argv[1:])
v = runpy.run_path("scripts/verify-store-payload.py")
with ZipFile(previous) as prior, ZipFile(package) as z:
    entries = {unquote(i.filename).replace("\\","/").lower():i for i in z.infolist() if not i.is_dir()}
    require(len(entries) == sum(not i.is_dir() for i in z.infolist()), "Duplicate names")
    require(z.testzip() is None and "appxsignature.p7x" not in entries, "Unsigned package integrity")
    def read(name):
        return z.read(entries[name.lower()])
    xml = ET.fromstring(read("AppxManifest.xml"))
    (evidence/"AppxManifest.xml").write_bytes(read("AppxManifest.xml"))
    require(startup(xml) == startup(ET.fromstring(prior.read("AppxManifest.xml"))), "Startup changed")
    ext, task = startup(xml)
    require(ext["EntryPoint"] == "Windows.FullTrustApplication" and ext["Executable"] == r"app\Bug Pocket.exe"
            and task["TaskId"] == "BugPocketStartup" and task["Enabled"] == "false", "Unexpected startup")
    require(len(xml.findall("{*}Applications/{*}Application/{*}Extensions/{*}Extension[@Category='windows.startupTask']")) == 1, "Startup scope")
    require(xml.find("{*}Properties/{*}PublisherDisplayName").text == "Examen QA", "Publisher display name")
    v["verify_icons"](z, entries, v["read_icon_inputs"]())
    v["verify_logo_references"](xml)
    family = xml.findall("{*}Dependencies/{*}TargetDeviceFamily")
    require(len(family)==1 and (family[0].get("MinVersion"),family[0].get("MaxVersionTested"))==("10.0.19045.0","10.0.26300.0"),"OS targets")
    staged = {"app/"+p.relative_to(stage).as_posix().lower():p for p in stage.rglob("*") if p.is_file()}
    require(set(staged) == {p for p in entries if p.startswith("app/")}, "Staged file list mismatch")
    for name, path in staged.items():
        require(sha(read(name)) == sha(path.read_bytes()), name)
    for name, digest in v["RETAINED_HASHES"].items():
        if not name.endswith("THIRD_PARTY_NOTICES.provisional.txt"):
            require(sha(read(name)) == digest, name)
    chromium = read("app/LICENSES.chromium.html").decode("utf8")
    section = re.search(r"DirectX-Shader-Compiler.*?<pre[^>]*>(.*?)</pre>", chromium, re.S|re.I)
    require(section and "University of Illinois" in html.unescape(section[1]) and len(section[1]) > 20000, "DXC notices")
    ofl = Path("src/renderer/public/notices/PlusJakartaSans-OFL.txt")
    notices = "app/resources/notices/"
    require(ofl.read_bytes() == read(notices+"originals/"+ofl.as_posix()) and ofl.read_bytes() in read(notices+"THIRD_PARTY_NOTICES.provisional.txt"), "OFL")
    require(sha(read("app/ffmpeg.dll")) == "7e700613cfdf5df4a610aa46b45f955efb5212c0813278dfd6d2b2cb79241630", "FFmpeg")
    sqlite = "node_modules/better-sqlite3/prebuilds/win32-x64.node"
    require(read("app/resources/app.asar.unpacked/"+sqlite) == Path(sqlite).read_bytes(), "SQLite prebuild")
    require(read("app/resources/store-startup/bug_pocket_store_startup.node") == Path("native/store-startup/build/Release/bug_pocket_store_startup.node").read_bytes(), "bridge")
    with z.open(entries["app/resources/app.asar"]) as stream:
        current = index(stream)
    names = sorted(current)
    (evidence/"contents.txt").write_text("\n".join(sorted(i.filename for i in entries.values())),encoding="utf8")
    (evidence/"asar.txt").write_text("\n".join(names),encoding="utf8")
    require(sqlite in names, "Missing SQLite index")
    bad = re.compile(r"(^|/)(default_app\.asar|d3dcompiler_47\.dll|\.git|\.github|__tests__|tests?|fixtures|build|obj|\.vite|\.vscode|tsconfig.*\.json|binding\.gyp)(/|$)|\.(map|pdb|obj|exp|lib|ilk|tsbuildinfo|tsx?|jsx|gypi?|vcxproj|sln|cc|cpp)$|\.(spec|test)\.[cm]?js$|better-sqlite3/(src|deps)/",re.I)
    offending = [n for n in list(entries)+names if bad.search(n) or ("better-sqlite3/prebuilds/" in n and not n.endswith(sqlite))]
    require(not offending, offending)
    report_exclusions(baseline, current, evidence)
    print("Checked",len(entries),"package files and",len(names),"ASAR entries. Review both inventories in",evidence)
