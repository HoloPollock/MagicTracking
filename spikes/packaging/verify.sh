#!/usr/bin/env bash
# Usage: ./verify.sh http://localhost:3000
# Checks the four acceptance behaviours from issue #3 against a running build.
base=${1:-http://localhost:3000}
check() { # name url
  local out; out=$(curl -s -o /tmp/claude-0/body -w '%{http_code} %{content_type}' "$base$2")
  printf '%-22s %-18s -> %s | %s\n' "$1" "$2" "$out" "$(head -c 160 /tmp/claude-0/body | tr '\n' ' ')"
}
check "health JSON"        /api/v1/health
check "unknown API 404"    /api/v1/nope
check "unknown API nested" /api/auth/nope/deep
check "deep link refresh"  /matches/abc
check "root"               /
check_html() { local out; out=$(curl -s -H "accept: text/html" -o /tmp/claude-0/body -w "%{http_code} %{content_type}" "$base$1"); printf "%-22s %-18s -> %s | %s\n" "unknown API, browser" "$1" "$out" "$(head -c 100 /tmp/claude-0/body)"; }
check_html /api/v1/nope
check "transaction demo"   /api/v1/tx-demo
