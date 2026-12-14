#!/usr/bin/env bash
set -euo pipefail

# The test comes through Caddy so it checks both frontend routing and API auth.
base="${1:-http://127.0.0.1:18082}"
for ((attempt = 1; attempt <= 20; attempt++)); do
  home=$(curl --noproxy '*' -s -o /dev/null -w '%{http_code}' --max-time 5 "$base/" || true)
  auth=$(curl --noproxy '*' -s -o /dev/null -w '%{http_code}' --max-time 5 "$base/api/video-analysis/active-job" || true)
  if [[ "$home" == 200 && "$auth" == 401 ]]; then
    printf 'Console HTTP %s, signed-out analysis API HTTP %s\n' "$home" "$auth"
    exit 0
  fi
  sleep 2
done
printf 'Console check failed (home HTTP %s, signed-out analysis API HTTP %s).\n' "$home" "$auth" >&2
exit 1
