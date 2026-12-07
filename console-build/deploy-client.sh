#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"
bun ./client/build-local.mjs
EXPORT="$(cd "$ROOT/../console-export" && pwd)"
DEST="$EXPORT/dist"
mkdir -p "$DEST"
# The portable launchers use server.js. Build it from the same checkout as
# the UI, so changes to routes and actions ship together.
SERVER_BUNDLE="$(mktemp -d "$EXPORT/.server-build.XXXXXX")"
trap 'rm -rf "$SERVER_BUNDLE"' EXIT
bun build ./server-local.ts --target=bun --outfile="$SERVER_BUNDLE/server.js"
mv "$SERVER_BUNDLE/server.js" "$EXPORT/server.js"
rsync -a --delete "$ROOT/client/dist/" "$DEST/"
# Drop stale hashed bundles (keep only files referenced by index.html)
REF_JS="$(grep -oE 'assets/(index|main)-[^"]+\.js' "$DEST/index.html" | head -1)"
REF_CSS="$(grep -oE 'assets/(index|main)-[^"]+\.css' "$DEST/index.html" | head -1)"
for f in "$DEST/assets"/index-*.js "$DEST/assets"/main-*.js; do
  [[ -f "$f" ]] || continue
  rel="assets/$(basename "$f")"
  if [[ "$rel" != "$REF_JS" ]]; then rm -f "$f"; fi
done
for f in "$DEST/assets"/index-*.css; do
  [[ -f "$f" ]] || continue
  rel="assets/$(basename "$f")"
  if [[ "$rel" != "$REF_CSS" ]]; then rm -f "$f"; fi
done
echo "Deployed UI to $DEST and rebuilt $EXPORT/server.js"
