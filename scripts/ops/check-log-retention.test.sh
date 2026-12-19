#!/usr/bin/env bash
# Case table for check-log-retention.sh (#512): a stub stands in for `vercel logs`, and each case
# sets what the recent and old windows answer and the exit code the check must give. The stub also
# records the window of every read, and the window cases check those against the clock.
# Run: bash scripts/ops/check-log-retention.test.sh
# Prints one line per case; exit 0 when every case matches, 1 otherwise.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
bad=0

# The stub answers by source ($1) and window: a --since within the last two days is "recent".
# STUB_<SOURCE>_<WINDOW> is a record count, "error" (exit 1 after printing the token to stderr, as
# a careless CLI might), "cleanfail" (a clean empty answer, then exit 1), "partial" (a summary with an excluded
# interval), "nosummary" (a record and no summary line), "contradict" (a record, then a summary
# that says 0), "twosummaries" (1 then 0), or "nointervals" (a summary without excludedIntervals).
# It appends "<source> <since> <until>" to $STUB_RECORD for every read.
cat > "$tmp/logs" << 'STUB'
#!/usr/bin/env bash
source=$1
shift
since= until=
while [ $# -gt 0 ]; do
  case $1 in
    --since) since=$2 ;;
    --until) until=$2 ;;
  esac
  shift
done
echo "$source $since $until" >> "$STUB_RECORD"
window=OLD
[ "$(date -u -d "$since" +%s)" -ge $(($(date -u +%s) - 2 * 86400)) ] && window=RECENT
var="STUB_$(tr '[:lower:]' '[:upper:]' <<<"$source")_$window"
answer=${!var:-0}
echo "Fetching logs..." # the CLI prints non-JSON lines too
case $answer in
  error)
    echo "Error: token $VERCEL_TOKEN was refused" >&2
    exit 1
    ;;
  cleanfail)
    echo '{"type":"summary","recordsReturned":0,"excludedIntervals":[]}'
    exit 1
    ;;
  nosummary) echo '{"type":"log","data":{}}' ;;
  contradict)
    echo '{"type":"log","data":{}}'
    echo '{"type":"summary","recordsReturned":0,"excludedIntervals":[]}'
    ;;
  twosummaries)
    echo '{"type":"log","data":{}}'
    echo '{"type":"summary","recordsReturned":1,"excludedIntervals":[]}'
    echo '{"type":"summary","recordsReturned":0,"excludedIntervals":[]}'
    ;;
  nointervals) echo '{"type":"summary","recordsReturned":0}' ;;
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
  : > "$tmp/record"
  env VERCEL_TOKEN=stub VERCEL_LOGS_CMD="$tmp/logs" STUB_RECORD="$tmp/record" STUB_RUNTIME_RECENT=1 STUB_REQUESTS_RECENT=1 "$@" \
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
case_ 2 "the control read errors" STUB_RUNTIME_RECENT=error
case_ 2 "the control read is partial" STUB_REQUESTS_RECENT=partial
case_ 2 "the control read has no summary" STUB_RUNTIME_RECENT=nosummary
case_ 2 "a clean empty answer from a command that failed" STUB_RUNTIME_OLD=cleanfail
case_ 2 "the same on the control read" STUB_REQUESTS_RECENT=cleanfail
case_ 1 "a proven old record stays a failure when the next read errors" STUB_RUNTIME_OLD=1 STUB_REQUESTS_OLD=error
case_ 1 "and when the next control read is empty" STUB_RUNTIME_OLD=1 STUB_REQUESTS_RECENT=0
case_ 1 "and when the next control read errors" STUB_RUNTIME_OLD=1 STUB_REQUESTS_RECENT=error
case_ 2 "no token" VERCEL_TOKEN=
case_ 2 "a figure Vercel can't be asked about" RETENTION_DAYS=31
case_ 2 "a figure that is not a number" RETENTION_DAYS=1d
case_ 1 "a shorter promise with records past it" RETENTION_DAYS=7 STUB_REQUESTS_OLD=1
case_ 2 "a figure with a leading zero (bash would read it as octal 24)" RETENTION_DAYS=030 STUB_RUNTIME_OLD=1
case_ 2 "a figure that is not valid octal" RETENTION_DAYS=08 STUB_RUNTIME_OLD=1
case_ 2 "a figure too long for bash arithmetic" RETENTION_DAYS=18446744073709551516
case_ 2 "zero days" RETENTION_DAYS=0
case_ 2 "a record line with a summary that says 0" STUB_RUNTIME_OLD=contradict
case_ 2 "two summary lines" STUB_REQUESTS_OLD=twosummaries
case_ 2 "a summary without excludedIntervals" STUB_RUNTIME_OLD=nointervals

# The windows the check asked for, read back from the stub's record of the last case run:
# control = the last 24 hours; old = now − (days+2) d + 1 h → now − (days+1) d, for both sources.
windows_() { # $1 = days, $2 = name, rest = environment for the check
  local days=$1 name=$2 before after problems="" source
  shift 2
  before=$(date -u +%s)
  case_ 0 "$name" "$@"
  after=$(date -u +%s)
  [ "$(wc -l < "$tmp/record")" = 4 ] || problems+=" expected 4 reads, got $(wc -l < "$tmp/record");"
  for source in runtime requests; do
    local rs ru os ou
    read -r _ rs ru < <(grep "^$source " "$tmp/record" | sed -n 1p)
    read -r _ os ou < <(grep "^$source " "$tmp/record" | sed -n 2p)
    rs=$(date -u -d "$rs" +%s) ru=$(date -u -d "$ru" +%s) os=$(date -u -d "$os" +%s) ou=$(date -u -d "$ou" +%s)
    [ "$ru" -ge "$before" ] && [ "$ru" -le "$after" ] || problems+=" $source control does not end now;"
    [ $((ru - rs)) = 86400 ] || problems+=" $source control is not 24 hours;"
    [ $((ru - ou)) = $(((days + 1) * 86400)) ] || problems+=" $source old window does not end $((days + 1)) days ago;"
    [ $((ou - os)) = $((23 * 3600)) ] || problems+=" $source old window is not the 23 hours before its end;"
  done
  if [ -z "$problems" ]; then
    echo "ok   $name: windows"
  else
    echo "FAIL $name: windows:$problems"
    bad=1
  fi
}
windows_ 30 "the default asks for the last 24 hours and days 31 to 32"
windows_ 7 "a 7-day figure asks for days 8 to 9" RETENTION_DAYS=7
windows_ 1 "a 1-day figure asks for days 2 to 3" RETENTION_DAYS=1

# A failed read shows the command's own error, with the token blanked out.
shown=$(env VERCEL_TOKEN=s3cret-value VERCEL_LOGS_CMD="$tmp/logs" STUB_RECORD="$tmp/record" STUB_RUNTIME_RECENT=error \
  bash "$here/check-log-retention.sh" 2>&1)
if grep -q 'token <token> was refused' <<<"$shown" && ! grep -q 's3cret' <<<"$shown"; then
  echo "ok   a failed read shows the command's error without the token"
else
  echo "FAIL a failed read shows the command's error without the token"
  bad=1
fi

exit "$bad"
