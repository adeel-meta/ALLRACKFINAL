#!/usr/bin/env bash
# Thin wrapper — logic lives in bootstrap-server.sh set-operator.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
exec bash "$ROOT/bootstrap-server.sh" set-operator "$@"