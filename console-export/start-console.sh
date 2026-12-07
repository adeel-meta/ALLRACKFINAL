#!/bin/sh
# ALL Rack Operator Console — local launcher (Linux / macOS, or Git Bash on Windows).
# Usage: sh start-console.sh   (uses the bun on your PATH)
set -e
cd "$(dirname "$0")"
# In a source checkout, use the launcher that also starts native inference.
if [ -f ../start-console.sh ] && [ -f ../backend/native_app.py ] && [ -f ../console-build/server-local.ts ]; then
  exec bash ../start-console.sh "$@"
fi
mkdir -p data
echo "Starting ALL Rack Operator Console..."
echo "Open http://localhost:8130 in your browser."
exec bun server.js
