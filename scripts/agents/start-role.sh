#!/usr/bin/env bash
# Starts an agent's shift when a GitHub event gives it work (agents/README.md §10, #314).
# Used by .github/workflows/start-role.yml; cases are in tests/unit/agents/start-role.test.ts.
#   start-role.sh route                       reads $GITHUB_EVENT_PATH, prints role=, work= and since=
#   start-role.sh start <role> <work> <since>  starts the role once it is idle and the work still waits
# <work> is an issue number, "queue" (anything ready in the lane) or "release" (a failed release).
set -euo pipefail

route() {
  jq -r '
    def lane: [.issue.labels[].name | select(startswith("lane:")) | ltrimstr("lane:")][0] // "";
    def has($l): any(.issue.labels[]; .name == $l);
    (if .workflow_run then {role: "ops", work: "release", since: .workflow_run.updated_at}
     elif .action == "closed" then {role: lane, work: "queue", since: .issue.updated_at}
     else {work: .issue.number, since: .issue.updated_at, role: (
       if (.label.name | startswith("ask:")) then (.label.name | ltrimstr("ask:"))
       elif has("status:needs-design") then "design"
       elif has("status:ready") or has("status:changes-requested") then lane
       else "" end)}
     end)
    | if (.role | IN("frontend", "backend", "design", "ops")) then . else .role = "" end
    | "role=\(.role)\nwork=\(.work)\nsince=\(.since)"' "$GITHUB_EVENT_PATH"
}

waiting='def waits: [.labels[].name] as $l | .state == "open" and (.pull_request | not) and (
  ($l | index("ask:" + $role)) or
  ($role == "design" and ($l | index("status:needs-design"))) or
  (($l | index("lane:" + $role)) and (($l | index("status:ready")) or ($l | index("status:changes-requested")))));'

still_waiting() {
  local path found
  case "$work" in
    release) return 0 ;;
    queue) path='issues?state=open&per_page=100' ;;
    *) path="issues/$work" ;;
  esac
  found=$(gh api "repos/$repo/$path") || { echo "::error::Could not read the board for $name."; exit 1; }
  jq -e --arg role "$role" "$waiting [.] | flatten | any(.[]; waits)" <<< "$found" > /dev/null
}

# Sets state (running or ended), started and touched (epoch seconds) from the role's handoff issue.
read_handoff() {
  local note line
  note=$(gh api "repos/$repo/issues?labels=handoff&state=open&per_page=100" |
    jq -c --arg title "Handoff: $name" '[.[] | select(.title == $title)][0] // {body: "", updated_at: "1970-01-01T00:00:00Z"}')
  touched=$(date -d "$(jq -r .updated_at <<< "$note")" +%s)
  line=$(jq -r '.body // ""' <<< "$note" | grep -m1 -i 'Status: running' || true)
  state=ended
  started=$touched
  if [ -n "$line" ] && [ $(($(date +%s) - touched)) -lt 3600 ]; then
    state=running
    started=$(date -d "$(sed -E 's/.*since[[:space:]]+//I; s/[^0-9TZ:-]+$//' <<< "$line")" +%s 2> /dev/null) || started=$touched
  fi
}

start() {
  role=$1 work=$2
  local since token id text fired
  since=$(date -d "$3" +%s)
  repo=$GITHUB_REPOSITORY
  case "$role" in
    frontend) name='Dev Frontend' id=trig_019NWgyoKDA48C3sbVL6HDWt token=${FRONTEND_ROUTINE_TOKEN:-} ;;
    backend) name='Dev Backend' id=trig_01NoRU1uXRcP4z3AVbaHkByi token=${BACKEND_ROUTINE_TOKEN:-} ;;
    design) name='Designer' id=trig_01EUTBRks2tbf5L5V2NZieLX token=${DESIGN_ROUTINE_TOKEN:-} ;;
    ops) name='Ops' id=trig_01Ck3xMbwNT1Q38y7Frf5RLQ token=${OPS_ROUTINE_TOKEN:-} ;;
    *) echo "::error::Unknown role '$role'."; exit 1 ;;
  esac
  case "$work" in
    release) text='The production release failed on main. Look at it first.' ;;
    queue) text='A ticket in your lane closed and more work is waiting. Follow your picking order.' ;;
    '' | *[!0-9]*) echo "::error::Unknown work '$work'."; exit 1 ;;
    *) text="Ticket #$work is waiting for you. Handle it first." ;;
  esac
  [ -n "$token" ] || { echo "::error::The $role routine token is not set in the routines environment."; exit 1; }

  while read_handoff && [ "$state" = running ]; do
    if [ "$started" -ge "$since" ]; then echo "$name started after this event, so it has seen the work."; return; fi
    echo "$name is in a shift that began before this event; waiting for it to end."
    sleep 60
  done
  still_waiting || { echo "Nothing is waiting for $name any more."; return; }

  fired=$(date +%s)
  curl -fsS -X POST "https://api.anthropic.com/v1/claude_code/routines/$id/fire" \
    -H "Authorization: Bearer $token" \
    -H 'anthropic-beta: experimental-cc-routine-2026-04-01' \
    -H 'anthropic-version: 2023-06-01' \
    -H 'Content-Type: application/json' \
    --data "$(jq -nc --arg text "$text" '{text: $text}')" -o /dev/null
  echo "Started $name: $text"

  # Hold this role's place in line until the shift shows as running, or the next event starts a second one.
  for _ in $(seq 15); do
    sleep 20
    read_handoff || continue
    if [ "$touched" -ge "$fired" ]; then echo "$name is running."; return; fi
  done
  echo "::notice::$name hasn't marked its handoff as running after 5 minutes (it may have skipped for usage)."
}

"$@"
