#!/bin/sh
# Builds artifact/index.html, the page of the p2kit desk desktop app: shell.html with engine.ts bundled and inlined.
# Run it after any change under hooks/ the desk uses, then republish with the pm-app skill. ESBUILD overrides the binary.
set -e
cd "$(dirname "$0")"
E=${ESBUILD:-$(command -v esbuild || ls ~/.npm/_npx/*/node_modules/.bin/esbuild 2>/dev/null | head -1)}
[ -n "$E" ] || { echo "esbuild not found: install it or set ESBUILD" >&2; exit 1; }
OUT=$(mktemp -d)
"$E" engine.ts --bundle --format=iife --global-name=P2kit --platform=neutral --target=es2022 --outfile="$OUT/engine.js" --log-level=warning
# The bundle carries the board's own <script> markup in strings: none of it may close the inline element.
node -e '
const fs = require("fs")
const js = fs.readFileSync(process.argv[1], "utf8").replaceAll("</script", "<\\/script")
fs.writeFileSync("index.html", fs.readFileSync("shell.html", "utf8").replace("/*BUNDLE*/", () => js))
' "$OUT/engine.js"
rm -rf "$OUT"
wc -c index.html
