#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
npub=$(grep -m1 "^npub1" .napplet/author 2>/dev/null || true)
if [ -z "$npub" ]; then
  echo "deploy-napplet: no author npub in .napplet/author yet" >&2
  exit 3
fi
targets=$(node scripts/resolve-targets.mjs "$npub")
relays=$(printf '%s\n' "$targets" | sed -n 's/^RELAYS=//p')
servers=$(printf '%s\n' "$targets" | sed -n 's/^SERVERS=//p')
args=""
for relay in $relays; do args="$args --relay $relay"; done
for server in $servers; do args="$args --server $server"; done
# shellcheck disable=SC2086
exec napplet deploy $args "$@"
