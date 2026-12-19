#!/usr/bin/env bash
# Case table for check-log-retention.sh (#512): a stub stands in for `vercel logs`, and each case
# sets what the recent and old windows answer and the exit code the check must give.
# Run: bash scripts/ops/check-log-retention.test.sh
# Prints one line per case; exit 0 when every case matches, 1 otherwise.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
bad=0

# The stub answers by source ($1) and window: a --since within the last two days is "recent".
# STUB_<SOURCE>_<WINDOW> is a record count, "error" (exit 1), "partial" (a summary with an excluded
# interval), or "nosummary" (a record and no summary line).
cat > "$tmp/logs" << 'STUB'
#!/usr/bin/env bash
source=$1
since=$3
window=OLD
[ "$(date -u -d "$since" +%s)" -ge $(($(date -u +%s) - 2 * 86400)) ] && window=RECENT
var="STUB_$(tr '[:lower:]' '[:upper:]' <<<"$source")_$window"
answer=${!var:-0}
echo "Fetching logs..." # the CLI prints non-JSON lines too
case $answer in
  error) exit 1 ;;
  nosummary) echo '{"type":"log","data":{}}' ;;
  partial) echo '{"type":"summary","recordsReturned":0,"excludedIntervals":[{"start":"x","end":"y"}]}' ;;
  0) echo '{"type":"summary","recordsReturned":0,"excludedIntervals":[]}' ;;
  *)
    echo '{"type":"log","data":{}}'
    echo "{\"type\":\"summary\",\"recordsReturned\":$answer,\"excludedIntervals\":[]}"
    ;;
esac
STUB
chmod +x "$tmp/logs"

case_() { # $1 = expected exit, $2 = name, rest = environment for the check
  local want=$1 name=$2 got
  shift 2
  env VERCEL_TOKEN=stub VERCEL_LOGS_CMD="$tmp/logs" STUB_RUNTIME_RECENT=1 STUB_REQUESTS_RECENT=1 "$@" \
    bash "$here/check-log-retention.sh" > /dev/null 2>&1
  got=$?
  if [ "$got" = "$want" ]; then
    echo "ok   $name (exit $got)"
  else
    echo "FAIL $name: expected exit $want, got $got"
    bad=1
  fi
}

case_ 0 "recent records, nothing old"
case_ 1 "an old runtime line comes back" STUB_RUNTIME_OLD=1
case_ 1 "an old request record comes back" STUB_REQUESTS_OLD=1
case_ 2 "no recent runtime lines: an empty old window proves nothing" STUB_RUNTIME_RECENT=0
case_ 2 "no recent request records" STUB_REQUESTS_RECENT=0
case_ 2 "the old read errors" STUB_REQUESTS_OLD=error
case_ 2 "the old read is partial" STUB_RUNTIME_OLD=partial
case_ 2 "the answer has no summary" STUB_REQUESTS_OLD=nosummary
case_ 2 "no token" VERCEL_TOKEN=
case_ 2 "a figure Vercel can't be asked about" RETENTION_DAYS=31
case_ 2 "a figure that is not a number" RETENTION_DAYS=1d
case_ 1 "a shorter promise with records past it" RETENTION_DAYS=7 STUB_REQUESTS_OLD=1

exit "$bad"
