#!/usr/bin/env bash
# Fail when a GitHub workflow can print a typed name in its run log (#508).
# The repository is public, so Actions logs are too. GitHub prints a step's `env:` block and its
# script before the script runs, so a personal input passed through `${{ inputs.* }}` is shown
# unmasked even if that step masks it. The safe pattern: the job's first step reads the input from
# "$GITHUB_EVENT_PATH" and emits `::add-mask::`; later steps read it from that file too.
# Usage: scripts/ops/check-workflow-inputs.sh [repo-root]
# Exit 0 and "OK ..." when clean; one "FAIL ..." line per problem and exit 1 otherwise.
set -uo pipefail
root=${1:-.}
dir=$root/.github/workflows
# Inputs that hold personal data in every workflow, then "<file>:<input>" for ones that only do so
# in one workflow (erase-member's confirm is typed as "erase <team name> / <display name>").
personal='display_name|team_name'
also='erase-member.yml:confirm'
fail=0
flag() {
  echo "FAIL $1"
  fail=1
}
[ -d "$dir" ] || { echo "FAIL no workflows directory at $dir"; exit 1; }
shopt -s nullglob
count=0
for f in "$dir"/*.yml "$dir"/*.yaml; do
  count=$((count + 1))
  name=${f##*/}
  names=$personal
  for extra in $also; do
    [ "${extra%%:*}" = "$name" ] && names="$names|${extra#*:}"
  done
  # Whole-line comments may name the inputs; code may not.
  code=$(grep -nvE '^[[:space:]]*#' "$f") || { flag "$name: could not read"; continue; }
  # 1. No personal input in a ${{ }} expression: inputs.x, inputs['x'], github.event.inputs.x,
  #    or a dump of all inputs through toJSON. (jq's `.inputs.x` on the event file is the safe read.)
  printf '%s\n' "$code" |
    grep -E "\\$\{\{[^}]*(inputs(\.|\[['\"])($names)([^A-Za-z0-9_]|$)|toJSON\([[:space:]]*(inputs|github|github\.event|github\.event\.inputs)[[:space:]]*\))" |
    while IFS= read -r line; do
      echo "FAIL $name:${line%%:*}: personal input in a \${{ }} expression; read it from \"\$GITHUB_EVENT_PATH\" after masking"
    done | grep . && fail=1
  # 2. A workflow that declares a personal input masks it in the first step of every job.
  printf '%s\n' "$code" | grep -qE "^[0-9]+:[[:space:]]+($personal):[[:space:]]*$" || continue
  awk '
    /^[[:space:]]*steps:[[:space:]]*$/ { job++; state = 1; next }
    state == 1 && /^[[:space:]]*-[[:space:]]/ { match($0, /^[[:space:]]*/); indent = RLENGTH; state = 2; first[job] = $0; next }
    state == 2 {
      match($0, /^[[:space:]]*/)
      if ($0 ~ /[^[:space:]]/ && RLENGTH <= indent) { state = 0; next }
      first[job] = first[job] "\n" $0
    }
    END {
      if (job == 0) print "no steps found"
      for (j = 1; j <= job; j++)
        if (first[j] !~ /::add-mask::/ || first[j] !~ /GITHUB_EVENT_PATH/) print "job " j
    }
  ' "$f" | while IFS= read -r where; do
    echo "FAIL $name: $where: the first step must read the typed names from \"\$GITHUB_EVENT_PATH\" and ::add-mask:: them"
  done | grep . && fail=1
done
[ "$count" -gt 0 ] || flag "no workflow files in $dir"
[ "$fail" = 0 ] || exit 1
echo "OK $count workflows: no personal input reaches a run log unmasked"
