#!/usr/bin/env bash
# Check the Vercel settings that collect request data without any repo change (#496, spike #379):
# Web Analytics must be off, Speed Insights never on, and the team must have no log drains.
# Expected state: docs/ops/RUNBOOK.md "Observability" ("Nothing else collects request data").
# Usage: VERCEL_TOKEN=<token> scripts/ops/check-vercel-tracking.sh
#   In the Ops cloud session the proxy injects the real token: VERCEL_TOKEN=proxy-injected.
#   VERCEL_PROJECT and VERCEL_TEAM override the project and team (defaults: runbook "Vercel account").
# The token is only sent in a header, never printed.
set -uo pipefail
if [ -z "${VERCEL_TOKEN:-}" ]; then
  echo "ERROR VERCEL_TOKEN is not set: this check needs Ops' Vercel API credential." >&2
  exit 2
fi
project=${VERCEL_PROJECT:-prj_lXBCGket20WGxJudIJDGGFf0J3Qc}
team=${VERCEL_TEAM:-team_5WyqJB7Hxaq4xuNphMmfLiBf}
api() { curl -fsS -H "Authorization: Bearer $VERCEL_TOKEN" "https://api.vercel.com$1"; }
fail=0
flag() {
  echo "FAIL $1"
  fail=1
}

if ! p=$(api "/v9/projects/$project?teamId=$team"); then
  echo "ERROR could not read the project from the Vercel API" >&2
  exit 2
fi
if ! drains=$(api "/v1/drains?teamId=$team"); then
  echo "ERROR could not read log drains from the Vercel API" >&2
  exit 2
fi

# A 200 with a body we don't recognise must not pass as clean: the project body must be this
# project, and the drains body an array or an object with a drains array.
if ! jq -e --arg p "$project" 'type == "object" and (.id == $p or .name == $p)' <<<"$p" >/dev/null 2>&1; then
  echo "ERROR the Vercel API answer for project $project is not that project" >&2
  exit 2
fi
if ! jq -e 'type == "array" or (type == "object" and (.drains | type) == "array")' <<<"$drains" >/dev/null 2>&1; then
  echo "ERROR the Vercel API answer for log drains is not a list of drains" >&2
  exit 2
fi

# Web Analytics: never enabled, or disabled at or after it was last enabled.
wa=$(jq -r '.webAnalytics // {} | [(.enabledAt // 0), (.disabledAt // 0)] | @tsv' <<<"$p")
read -r wa_on wa_off <<<"$wa"
if [ "$wa_on" != 0 ] && [ "$wa_off" -lt "$wa_on" ]; then
  flag "Web Analytics is enabled (enabledAt $wa_on, disabledAt $wa_off)"
fi

# Speed Insights: must never have been enabled.
si_on=$(jq -r '.speedInsights.enabledAt // 0' <<<"$p")
[ "$si_on" = 0 ] || flag "Speed Insights has enabledAt $si_on"

# Log drains on the team: must be none. The endpoint answers an array or {drains: [...]}.
n=$(jq -r 'if type == "array" then length else (.drains | length) end' <<<"$drains")
[ "$n" = 0 ] || flag "team has $n log drain(s)"

[ "$fail" = 0 ] && echo "OK Web Analytics off, Speed Insights never enabled, no log drains"
exit "$fail"
