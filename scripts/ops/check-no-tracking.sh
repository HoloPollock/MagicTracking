#!/usr/bin/env bash
# Fail when a tracker, an external script, or a wider CSP shows up (#496, spike #379).
# The "no third-party data collection" promise (#91) is otherwise only true because nobody added one.
# Usage: scripts/ops/check-no-tracking.sh <repo-root> [deployed-url]
# Exit 0 and "OK ..." when clean; one "FAIL ..." line per problem and exit 1 otherwise.
set -uo pipefail
root=${1:-.}
url=${2:-}
url=${url%/}
fail=0
flag() {
  echo "FAIL $1"
  fail=1
}
# Prints each line it reads as a FAIL with the given prefix; returns 0 if it printed anything.
flag_each() {
  local prefix=$1 line any=1
  while IFS= read -r line; do
    echo "FAIL $prefix$line"
    any=0
  done
  return $any
}
external_tags='<(script|link)[^>]+(src|href)="(https?:)?//[^"]+"'

# 1. Runtime dependencies against tracking, analytics and error-tracker SDKs.
#    devDependencies are never shipped, so dev tools such as @sentry/cli are not flagged.
deny='^(@vercel/(analytics|speed-insights)|@sentry/.*|posthog-.*|@segment/.*|mixpanel.*|@amplitude/.*|react-ga.*|vue-gtag.*|@datadog/browser-.*|dd-trace|logrocket|@fullstory/.*|@bugsnag/.*|hotjar.*|@hotjar/.*|plausible-tracker|@newrelic/.*|newrelic|@highlight-run/.*|@rollbar/.*|rollbar|@microsoft/applicationinsights-.*)$'
if deps=$(jq -r '.dependencies // {} | keys[]' "$root/package.json"); then
  grep -E "$deny" <<<"$deps" | sed 's/$/ (tracking SDK in dependencies)/' | flag_each 'dependency: ' && fail=1
else
  flag "could not read dependencies from $root/package.json"
fi

# 2. index.html: every <script src> and <link href> must be same-origin.
if [ -f "$root/index.html" ]; then
  grep -oE "$external_tags" "$root/index.html" | flag_each 'index.html external: ' && fail=1
else
  flag "$root/index.html not found"
fi

# 3. Built client assets: known tracker endpoints. Only the client (.output/public) is scanned;
#    OAuth provider hosts live in .output/server. A list, not "any host", because the bundle
#    legitimately contains strings such as w3.org SVG namespaces. Skipped when there is no build.
trackers='googletagmanager\.com|google-analytics\.com|/_vercel/(insights|speed-insights)|vitals\.vercel-insights\.com|plausible\.io|posthog\.com|segment\.(io|com)|sentry\.io|ingest\.sentry|mixpanel\.com|amplitude\.com|hotjar\.com|clarity\.ms|browser-intake-datadoghq|fullstory\.com|logrocket'
if [ -d "$root/.output/public" ]; then
  grep -rlE "$trackers" "$root/.output/public" | while IFS= read -r f; do
    echo "$f: $(grep -ohE "$trackers" "$f" | sort -u | tr '\n' ' ')"
  done | flag_each 'client bundle references a tracker: ' && fail=1
fi

# 4. CSP script-src and connect-src must stay exactly 'self' (vercel.json, and the live header).
csp_check() {
  local src=$1 csp=$2 d v
  if [ -z "$csp" ]; then
    flag "$src has no Content-Security-Policy"
    return
  fi
  for d in script-src connect-src; do
    v=$(tr ';' '\n' <<<"$csp" | sed 's/^ *//; s/ *$//' | grep "^$d " | cut -d' ' -f2-)
    [ "$v" = "'self'" ] || flag "$src $d is \"$v\" (expected 'self')"
  done
}
csp_check vercel.json "$(jq -r '[.headers[]?.headers[]? | select(.key | test("^content-security-policy$"; "i")) | .value][0] // empty' "$root/vercel.json")"

# 5. Live deployment: the CSP header actually served, and rule 2 on the served HTML.
if [ -n "$url" ]; then
  if ! headers=$(curl -fsSI "$url/"); then
    flag "live $url/ did not answer"
  else
    csp_check "live $url" "$(grep -i '^content-security-policy:' <<<"$headers" | head -1 | cut -d' ' -f2- | tr -d '\r')"
    if body=$(curl -fsS "$url/"); then
      grep -oE "$external_tags" <<<"$body" | flag_each 'live HTML external: ' && fail=1
    else
      flag "live $url/ HTML could not be fetched"
    fi
  fi
fi

[ "$fail" = 0 ] && echo "OK no third-party tracking found"
exit "$fail"
