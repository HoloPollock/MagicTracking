#!/usr/bin/env bash
# Check that Vercel no longer returns runtime log lines or request records older than the figure the
# privacy page promises (#512): 30 days, Vercel's limit with Observability Plus, which the owner
# chose to keep. A plan or add-on change must not lengthen retention unnoticed.
# Expected state: docs/ops/RUNBOOK.md "Observability" → Retention.
# Usage: VERCEL_TOKEN=<token> scripts/ops/check-log-retention.sh
#   In the Ops cloud session the proxy injects the real token: VERCEL_TOKEN=proxy-injected.
#   RETENTION_DAYS overrides the promised figure (default 30); VERCEL_PROJECT and VERCEL_SCOPE the
#   project and team; VERCEL_LOGS_CMD the command that runs `vercel logs` (the test stubs it).
# For each source it reads two windows:
#   recent: the last 24 hours. It must return a record, or an empty old window would prove nothing.
#   old:    from RETENTION_DAYS+2 days ago (plus an hour) to RETENTION_DAYS+1 days ago. It must be empty.
# Limits: Vercel refuses a window that starts more than 32 days ago, so at the default this sees
# days 31 to 32 only, and a RETENTION_DAYS above 30 can't be checked. The extra day is slack for
# Vercel's own deletion schedule. The token is only passed to the CLI; when a read fails, the CLI's
# last error lines are shown with the token blanked out.
# Exit: 0 nothing old came back; 1 a FAIL line was printed (even if a later read then failed);
# 2 the check couldn't tell.
set -uo pipefail
if [ -z "${VERCEL_TOKEN:-}" ]; then
  echo "ERROR VERCEL_TOKEN is not set: this check needs Ops' Vercel API credential." >&2
  exit 2
fi
# The CLI may quote only part of such a token in an error, which the blanking in count() would miss.
if [[ $VERCEL_TOKEN =~ [[:space:]] ]]; then
  echo "ERROR VERCEL_TOKEN contains whitespace (a trailing newline?): remove it and run again" >&2
  exit 2
fi
days=${RETENTION_DAYS:-30}
# One or two digits with no leading zero: bash would read 030 as octal and overflow on a long number.
if ! [[ $days =~ ^[1-9][0-9]?$ ]] || [ "$days" -gt 30 ]; then
  echo "ERROR RETENTION_DAYS must be a whole number from 1 to 30 (Vercel refuses windows that start more than 32 days ago)" >&2
  exit 2
fi
project=${VERCEL_PROJECT:-magictracking}
scope=${VERCEL_SCOPE:-goodbyte}

# The CLI refuses a token containing "-", so the proxy placeholder goes in without it.
token=$VERCEL_TOKEN
[ "$token" = proxy-injected ] && token=proxyinjected
vercel_logs() {
  VERCEL_TELEMETRY_DISABLED=1 bunx vercel@68.2.0 logs "$@" \
    --token "$token" --scope "$scope" --project "$project"
}
logs=${VERCEL_LOGS_CMD:-vercel_logs}

# Without every date the windows mean nothing: an empty `now` would still give dates around 1970.
no_dates() {
  echo "ERROR could not work out the $1 with date, so there is no window to ask about" >&2
  exit 2
}
iso() {
  local out
  out=$(date -u -d "@$1" +%Y-%m-%dT%H:%M:%SZ) && [ -n "$out" ] && echo "$out"
}
now=$(date -u +%s) && [ -n "$now" ] || no_dates "current time"
old_since=$(iso $((now - (days + 2) * 86400 + 3600))) || no_dates "start of the old window"
old_until=$(iso $((now - (days + 1) * 86400))) || no_dates "end of the old window"
recent_since=$(iso $((now - 86400))) || no_dates "start of the recent window"
recent_until=$(iso "$now") || no_dates "end of the recent window"

err=$(mktemp)
trap 'rm -f "$err"' EXIT
fail=0
# Stops on a read that can't be trusted. A FAIL already printed is proven, so it keeps exit 1.
stop() { [ "$fail" = 1 ] && exit 1 || exit 2; }

# Prints how many records the window returned (at most 1 is asked for). Exit 2 unless the answer is
# one complete read: exactly one summary line, a whole count that matches the record lines, and an
# empty list of excluded intervals. An error, a partial or a contradictory answer is not "empty".
count() { # $1 = source, $2 = since, $3 = until
  local out n
  if ! out=$($logs "$1" --since "$2" --until "$3" --limit 1 --json 2>"$err"); then
    echo "ERROR could not read $1 logs from $2 to $3" >&2
    local why
    why=$(tail -n 5 "$err")
    [ -n "$why" ] && echo "${why//"$token"/<token>}" >&2
    return 2
  fi
  n=$(grep '^{' <<<"$out" | jq -rs '
    (map(select(.type != "summary")) | length) as $records
    | map(select(.type == "summary"))
    | if length == 1 and (.[0].recordsReturned | type) == "number"
        and .[0].recordsReturned == $records and .[0].excludedIntervals == []
      then $records else empty end')
  if [ -z "$n" ]; then
    echo "ERROR the answer for $1 logs from $2 to $3 has no complete summary" >&2
    return 2
  fi
  echo "$n"
}

for source in runtime requests; do
  recent=$(count "$source" "$recent_since" "$recent_until") || stop
  if [ "$recent" = 0 ]; then
    echo "ERROR no $source records in the last 24 hours, so an empty old window would prove nothing" >&2
    stop
  fi
  old=$(count "$source" "$old_since" "$old_until") || stop
  if [ "$old" != 0 ]; then
    echo "FAIL $source records older than $days days are still readable ($old_since to $old_until)"
    fail=1
  fi
done

[ "$fail" = 0 ] && echo "OK no runtime or request records between $old_since and $old_until (older than $days days)"
exit "$fail"
