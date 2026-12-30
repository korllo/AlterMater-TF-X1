"""Build the single-file buyer login page from the staged source and first-party assets."""
from pathlib import Path
import re
import subprocess
import json

HERE = Path(__file__).resolve().parent
WEB = HERE.parent / "backend/web"


def render() -> str:
    page = (HERE / "login.source.html").read_text(encoding="utf-8")
    for filename, pattern, tag in (
        ("ui.css", r'<link rel="stylesheet" href="/assets/ui\.css(?:\?[^"]*)?">', "style"),
        ("common.js", r'<script src="/assets/common\.js(?:\?[^"]*)?"></script>', "script"),
    ):
        # The portal version preserves response status for sign-in errors.
        source = PREFS if filename == "common.js" else WEB / "assets"
        text = (source / filename).read_text(encoding="utf-8")
        if filename == "common.js":
            # Keep only selectors and the exact shared API implementation.
            text = text[:text.index("  function toast(")] + "  g.UI = { $, $$, api };\n})(window);"
        else:
            # The rest belongs to the dashboard, tables, notifications and firmware.
            sections = [(":root {", ".shell {"), (".brand-mark {", ".brand-text {"),
                        (".btn {", ".seg {"), (".field {", ".inline {"), (".fine {", ".mono {")]
            parts = []
            for start, stop in sections:
                pos = text.index(start)
                parts.append(text[pos:text.index(stop, pos)])
            text = "\n".join(parts)
        if re.search(fr"</{tag}\b", text, re.I):
            raise ValueError(f"Unexpected closing {tag} tag in {filename}")
        if tag == "style" and re.search(r"@import\b|url\s*\(", text, re.I):
            raise ValueError(f"Review external references in {filename}")
        replacement = f"<{tag}>\n{text.rstrip()}\n</{tag}>"
        page, count = re.subn(pattern, lambda _: replacement, page)
        if count != 1:
            raise ValueError(f"Expected exactly one reference to {filename}, found {count}")
    if re.search(r"<(?:link|script|img)\b[^>]*\b(?:src|href)\s*=", page, re.I):
        raise ValueError("Unexpected external resource in login page")
    blocks = re.findall(r"<(style|script)>(.*?)</\1>", page, re.S)
    if [tag for tag, body in blocks] != ["style", "style", "script", "script"]:
        raise ValueError("Unexpected login page structure")
    script = r"""
const fs = require("node:fs");
const esbuild = require("esbuild");
if (esbuild.version !== "0.25.12") throw Error("Expected esbuild 0.25.12");
const sources = JSON.parse(fs.readFileSync(0,"utf8"));
process.stdout.write(JSON.stringify(sources.map(([tag, code]) => esbuild.transformSync(code, {
  loader:tag==="style"?"css":"js", target:tag==="style"?["safari14","chrome90"]:"es2020",
  minify:true, charset:"utf8", legalComments:"none"
}).code.trim())));
"""
    compact = json.loads(subprocess.check_output(["node", "-e", script], cwd=HERE,
                                                 input=json.dumps(blocks).encode()))
    for (tag, body), replacement in zip(blocks, compact, strict=True):
        if re.search(fr"</{tag}\b", replacement, re.I):
            raise ValueError("Unexpected closing tag")
        page = page.replace(f"<{tag}>{body}</{tag}>", f"<{tag}>{replacement}</{tag}>")
    return page



PORTAL = WEB / "portal"
RELEASE = PORTAL / "releases/20261230-0421"
PREFS = PORTAL / "releases/20261214-prefs"
WORK = PORTAL / "releases/20261215-workspace"
LATENCY = PORTAL / "releases/20261215-latency"


def outputs():
    yield PORTAL / "login.html", render().encode("utf-8")
    for name, inputs in {
        "core.css": [WEB / "assets/ui.css", PREFS / "portal.css", WORK / "console.css", WORK / "markets-ui.css"],
        "portal.js": [PREFS / "common.js", PREFS / "setup.js", WORK / "console.js", PORTAL / "portal.js"],
        "features.js": [WORK / "preview.js", LATENCY / "firmware-panel.js", LATENCY / "markets.js"],
    }.items():
        joiner = "\n;\n" if name.endswith(".js") else "\n"
        parts = [path.read_text(encoding="utf-8").rstrip() for path in inputs]
        if name.endswith(".css") and any(re.search(r"@import\b|url\s*\(", s, re.I) for s in parts):
            raise ValueError("Review relative CSS paths before bundling.")
        yield RELEASE / name, (joiner.join(parts) + "\n").encode("utf-8")


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    for path, data in outputs():
        if args.check:
            if not path.is_file() or path.read_bytes() != data:
                raise SystemExit(f"Stale bundle {path.name}")
        else:
            if path.parent == RELEASE and path.exists() and path.read_bytes() != data:
                raise SystemExit("Use a new release URL for modified immutable assets.")
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        print(path.name, len(data))
