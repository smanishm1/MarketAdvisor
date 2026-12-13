"""Build the portable ZIP using the official Node.js Windows x64 release ZIP."""

import argparse
import hashlib
import json
import shutil
import tempfile
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parent.parent
NODE_FOLDER = "node-v24.22.3-win-x64"
# Published at https://nodejs.org/dist/v24.22.3/SHASUMS256.txt
NODE_SHA256 = "e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f"
APP_FILES = (
    "scripts/start.mjs",
    "trading/config.mjs",
    "trading/engine.mjs",
    "trading/local-db.mjs",
    "trading/market.mjs",
    "trading/service.mjs",
    "trading/data/seed.json",
    "public/terminal.html",
    "public/desk.js",
    "public/chart.js",
    "public/format.js",
    "public/panels.js",
    "public/session-time.js",
    "public/desk.css",
    "public/favicon.svg",
    "public/glyphs.svg",
    "public/lucide-LICENSE.txt",
    "public/fonts/dm-sans.woff2",
    "public/fonts/dm-sans-LICENSE.txt",
    "public/fonts/instrument-serif.woff2",
    "public/fonts/instrument-serif-LICENSE.txt",
)


def build(runtime, destination):
    with runtime.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != NODE_SHA256:
            raise ValueError("The runtime ZIP did not match the official Node.js checksum.")

    journal = "drizzle/meta/_journal.json"
    entries = json.loads((PROJECT / journal).read_text(encoding="utf-8"))["entries"]
    migrations = [f"drizzle/{entry['tag']}.sql" for entry in entries]
    with tempfile.TemporaryDirectory(dir=destination.parent) as staging:
        draft = Path(staging) / "Ledgerline.zip"
        with ZipFile(runtime) as upstream, ZipFile(draft, "x", ZIP_DEFLATED) as package:
            for name in ("Start Ledgerline.cmd", "Read me first.txt"):
                contents = (HERE / name).read_text(encoding="utf-8")
                package.writestr(name, contents.replace("\n", "\r\n"))
            for name in (*APP_FILES, journal, *migrations):
                package.write(PROJECT / name, "app/" + name)
            package.writestr("app/package.json", '{"name":"ledgerline","private":true,"type":"module"}\n')
            for name in ("node.exe", "LICENSE"):
                with upstream.open(f"{NODE_FOLDER}/{name}") as source, package.open("app/runtime/" + name, "w") as target:
                    shutil.copyfileobj(source, target)
        with ZipFile(draft) as package:
            bad = package.testzip()
            if bad:
                raise ValueError("Failed to verify archive entry " + bad)
        draft.replace(destination)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runtime", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    build(args.runtime, args.destination)
