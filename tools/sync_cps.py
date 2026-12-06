#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Install the published editor in the website shell. Run in the sync job's disposable checkout."""
import argparse
import hashlib
import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path, PurePosixPath
from zipfile import ZipFile
import bluetooth_cps

# The DM-36 Bluetooth overlay is donttellmeimcute's, for the DM-36 firmware; this fork's editor (jeffgus/DM32-nxdn-p25,
# DM-32 only) changes app.js beyond what the overlay patch applies to, so it is off here
BLUETOOTH = False

ROOT = Path(__file__).resolve().parents[1]
CATALOG = re.compile(r'(<script type="application/json" id="i18n">)(.*?)(</script>)', re.S)
ENTRY = re.compile(r'(<script type="module" src="(?:\.\./)+)static/(?:cps/[a-f0-9]{64}/)?js/editor/app\.js(?:\?v=[^"]+)?("></script>)')
PAGES = ("codeplug/index.html", "en/codeplug/index.html")


def editor_page(path, packaged, digest):
    html = (ROOT / path).read_text(encoding="utf-8")
    if len(CATALOG.findall(html)) != 1 or len(CATALOG.findall(packaged)) != 1:
        raise ValueError(f"Missing or ambiguous translations in {path}")
    strings = json.loads(CATALOG.search(html)[2])
    strings.update(json.loads(CATALOG.search(packaged)[2]))
    # The editor bundled with DM32 firmware only mentions that model's cable.
    language = "en" if path.startswith("en/") else "es"
    site_strings = json.loads((ROOT / f"generator/i18n/{language}.json").read_bytes())
    strings["editor.connect.none"] = site_strings["editor.connect.none"]
    if BLUETOOTH:
        strings.update(bluetooth_cps.strings(language))
    # Keep a translation containing '<' inside the JSON script.
    encoded = json.dumps(strings, ensure_ascii=False).replace("<", r"\u003c")
    html = CATALOG.sub(lambda m: m[1] + encoded + m[3], html)
    html, count = ENTRY.subn(lambda m: f"{m[1]}static/cps/{digest}/js/editor/app.js?v={digest[:10]}{m[2]}", html)
    if count != 1:
        raise ValueError(f"Expected one editor entry point in {path}")
    return html


def install(archive, version, digest):
    actual = hashlib.sha256(archive.read_bytes()).hexdigest()
    if digest != f"sha256:{actual}":
        raise ValueError("CPS ZIP does not match the GitHub release asset digest")
    published = json.loads((ROOT / "data/releases.json").read_text())["releases"][0]
    if published["version"] != version:
        raise ValueError(f"CPS {version} and site firmware {published['version']} differ")

    with tempfile.TemporaryDirectory(dir=ROOT) as tmp:
        stage = Path(tmp)
        with ZipFile(archive) as z:
            bundled = json.loads(z.read("data/releases.json"))["releases"][0]
            if (bundled["version"], bundled["sha256"]) != (version, published["sha256"]):
                raise ValueError("CPS catalog and the site firmware binary are from different releases")
            if len(set(z.namelist())) != len(z.infolist()):
                raise ValueError("Duplicate file in CPS archive")
            for name in z.namelist():
                if not name.startswith("static/js/") or name.endswith("/"):
                    continue
                rel = PurePosixPath(name)
                if ".." in rel.parts or "\\" in name:
                    raise ValueError(f"Invalid module path: {name}")
                target = stage / rel
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(z.read(name))
            if not (stage / "static/js/editor/app.js").is_file():
                raise ValueError("Missing CPS entry point")
            # Old packages contain the DM-32 alone. New packages also identify the DM-36
            # over the programming cable. Compare against the site's authoritative maps.
            packaged_radios = json.loads(z.read("data/radios.json"))
            catalog = ROOT / "data/radios.json"
            site_radios = json.loads(catalog.read_bytes())
            dm32 = next(r for r in site_radios["radios"] if r["id"] == "dm32")
            dm36 = next(r for r in site_radios["radios"] if r["id"] == "dm36")
            dm36_editor = {k: dm36[k] for k in ("id", "name", "codeplug")}
            allowed = [dict(site_radios, radios=rows) for rows in ([dm32], [dm32, dm36_editor])]
            if packaged_radios not in allowed:
                raise ValueError("Packaged CPS board definition differs from the site; review before publishing")
            packaged_pages = {}
            for path in PAGES:
                original = z.read(path).decode("utf-8")
                packaged_pages[path] = original
                (stage / path).parent.mkdir(parents=True, exist_ok=True)
                page = bluetooth_cps.translated(original, "en" if path.startswith("en/") else "es") if BLUETOOTH else original
                (stage / path).write_text(page, encoding="utf-8")

        editor_digest = bluetooth_cps.apply(stage) if BLUETOOTH else bluetooth_cps.module_digest(stage / "static/js")
        pages = {path: editor_page(path, original, editor_digest) for path, original in packaged_pages.items()}

        # Run the site's regressions against the exact module bytes going online.
        (stage / "data").mkdir()
        shutil.copy(catalog, stage / "data")
        shutil.copytree(ROOT / "tests", stage / "tests")
        pin = "optional-read-pin.test.mjs"
        shutil.copy(ROOT / "generator" / pin, stage / "tests" / pin)
        if BLUETOOTH:
            shutil.copy(ROOT / "generator/bluetooth-cps.test.mjs", stage / "tests/bluetooth-cps.test.mjs")
        subprocess.run(["node", "--test", *sorted((stage / "tests").glob("*.test.mjs"))], cwd=stage, check=True)

        dest = ROOT / "static/cps" / editor_digest
        dest.mkdir(parents=True, exist_ok=True)
        shutil.copytree(stage / "static/js", dest / "js", dirs_exist_ok=True)
        for path, html in pages.items():
            (ROOT / path).write_text(html, encoding="utf-8")
        for previous in dest.parent.iterdir():
            if previous != dest and re.fullmatch("[0-9a-f]{64}", previous.name) and previous.is_dir():
                shutil.rmtree(previous)
    state = {"version": version, "digest": digest, "editor_digest": f"sha256:{editor_digest}", "overlays": ["dm36-bluetooth"] if BLUETOOTH else []}
    (ROOT / "data/cps-release.json").write_text(json.dumps(state, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("version")
    parser.add_argument("digest")
    args = parser.parse_args()
    install(args.archive, args.version, args.digest)
