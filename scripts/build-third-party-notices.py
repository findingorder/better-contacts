#!/usr/bin/env python3
"""Builds THIRD-PARTY-NOTICES.txt: the licenses of the open-source packages in Better Contacts. The installers include
the file. Run it after changing dependencies, with the client's packages installed:

    python3 scripts/build-third-party-notices.py

It covers the Rust crates on every system the app is released for, and the npm packages in the client. Build and test
tools aren't in the app, so they are left out. Where a crate offers a choice including the MIT license, that is the one
used. A few packages name their license without including its text; they get the standard text.
"""

import json
import re
import subprocess
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "THIRD-PARTY-NOTICES.txt"
TARGETS = ["x86_64-unknown-linux-gnu", "aarch64-unknown-linux-gnu", "x86_64-pc-windows-msvc", "x86_64-apple-darwin", "aarch64-apple-darwin"]
LICENSE_FILE = re.compile(r"^(un)?licen[sc]e|^copying|^copyright|^notice", re.I)
# Packages whose license file is the standard text for others that include none.
STANDARD_TEXTS = {"BSL-1.0": "error-code", "BSD-3-Clause": "alloc-no-stdlib", "MPL-2.0": "cssparser"}
MIT = """MIT License

Copyright (c) {holders}

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE."""


def license_texts(folder, expression):
    files = sorted(path for path in folder.iterdir() if path.is_file() and LICENSE_FILE.match(path.name))
    choice = " AND " not in expression
    mit = [path for path in files if "MIT" in path.name.upper()]
    if choice and mit:
        files = mit + [path for path in files if re.match("notice|copyright", path.name, re.I)]
    return [path.read_text(encoding="utf-8", errors="replace").strip() for path in files]


def crates():
    """The crates compiled into the app, by id, on any of the released systems."""
    found = {}
    for target in TARGETS:
        command = ["cargo", "metadata", "--locked", "--format-version", "1", "--filter-platform", target]
        data = json.loads(subprocess.run(command, cwd=ROOT / "src-tauri", check=True, capture_output=True).stdout)
        packages = {package["id"]: package for package in data["packages"]}
        nodes = {node["id"]: node for node in data["resolve"]["nodes"]}
        seen, waiting = set(), [data["resolve"]["root"]]
        while waiting:
            crate = waiting.pop()
            if crate not in seen:
                seen.add(crate)
                waiting += [dep["pkg"] for dep in nodes[crate]["deps"] if any(kind["kind"] is None for kind in dep["dep_kinds"])]
        found.update({crate: packages[crate] for crate in seen if packages[crate]["source"]})
    return list(found.values())


def npm_packages():
    lock = json.loads((ROOT / "client/package-lock.json").read_text())
    for path, entry in lock["packages"].items():
        if path and not entry.get("dev") and not entry.get("optional"):
            yield path.rpartition("node_modules/")[2], entry, ROOT / "client" / path


def main():
    texts = defaultdict(list)
    rust = crates()
    folders = {package["name"]: Path(package["manifest_path"]).parent for package in rust}

    def add(label, found):
        for text in found:
            key = re.sub(r"\s+", " ", text)
            texts[key].append((label, text))

    for package in rust:
        expression = package["license"] or "see its license"
        label = f"{package['name']} {package['version']} ({expression}) {package['repository'] or ''}".rstrip()
        found = license_texts(Path(package["manifest_path"]).parent, expression)
        if not found and "MIT" in expression:
            authors = ", ".join(re.sub(r"\s*<.*?>", "", author) for author in package["authors"])
            found = [MIT.format(holders=authors or f"the {package['name']} authors")]
        elif not found:
            found = license_texts(folders[STANDARD_TEXTS[expression]], expression)
        add(label, found)
    for name, entry, folder in npm_packages():
        expression = entry.get("license", "see its license")
        found = license_texts(folder, expression)
        if not found and expression == "MIT":
            found = [MIT.format(holders=f"the {name} authors")]
        if not found:
            raise SystemExit(f"{name} ({expression}) has no license text")
        add(f"{name} {entry['version']} ({expression}) https://www.npmjs.com/package/{name}", found)

    parts = ["Better Contacts includes the open-source packages below. Each is listed with its license, followed by the\n"
             "license's text. The source code of each is at the address beside it.\n"]
    for group in sorted(texts.values(), key=lambda group: min(label.lower() for label, _ in group)):
        labels = sorted({label for label, _ in group}, key=str.lower)
        parts.append("=" * 100 + "\n" + "\n".join(labels) + "\n" + "-" * 100 + "\n\n" + group[0][1].replace("\r\n", "\n") + "\n")
    OUTPUT.write_text("\n".join(parts), encoding="utf-8")
    print(f"{OUTPUT.name}: {len(rust)} crates, {len(list(npm_packages()))} npm packages, {OUTPUT.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
