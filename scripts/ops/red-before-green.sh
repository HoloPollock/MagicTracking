#!/usr/bin/env bash
# Red-before-green check (#385, #423). Run from the repository root:
#   bash scripts/ops/red-before-green.sh <head> [base]      (base defaults to <head>^)
# QA on a PR checkout: bash scripts/ops/red-before-green.sh HEAD "$(git merge-base origin/main HEAD)"
#
# Runs the head's new and changed unit/frontend test files against the base code and reports each
# NEW test (by file and full name): `RED (ok)` fails on base, as it should; `GREEN-ON-BASE` already
# passes before the change. Exits 1 if any test is green on base, unless the diff touches nothing
# outside tests/** (a test-only PR pins existing behaviour, so green-on-base is expected).
# tests/integration/** is skipped: it needs Postgres. Accepted reasons for a GREEN-ON-BASE test are
# in docs/ops/RUNBOOK.md ("Red-before-green check").
set -euo pipefail

[ $# -ge 1 ] || { echo "usage: $0 <head> [base]" >&2; exit 2; }
head=$(git rev-parse --verify "$1^{commit}")
base=$(git rev-parse --verify "${2:-$1^}^{commit}")

changed=$(git diff --name-only --diff-filter=AM "$base" "$head" | grep -E '\.test\.ts$' || true)
integration=$(grep -E '^tests/integration/' <<<"$changed" || true)
files=$(grep -vE '^tests/integration/' <<<"$changed" | grep -v '^$' || true)
[ -z "$integration" ] || echo "Skipped (integration, needs Postgres): $(tr '\n' ' ' <<<"$integration")"
[ -n "$files" ] || { echo "No new or changed unit test files."; exit 0; }

wt=$(mktemp -d)
cleanup() { git worktree remove --force "$wt" >/dev/null 2>&1 || true; rm -rf "$wt"; git worktree prune; }
trap cleanup EXIT
git worktree add -q --detach "$wt" "$base"
ln -s "$PWD/node_modules" "$wt/node_modules"

# $1 = ref that supplies the test files; prints "file<TAB>full name<TAB>status" from a run on base code.
names() {
  local f present=()
  for f in $files; do
    mkdir -p "$wt/$(dirname "$f")"
    if git show "$1:$f" >"$wt/$f" 2>/dev/null; then present+=("$f"); else rm -f "$wt/$f"; fi
  done
  [ ${#present[@]} -gt 0 ] || return 0 # never run vitest with no filters (that runs the whole suite)
  (cd "$wt" && ./node_modules/.bin/vitest run "${present[@]}" --reporter=json --outputFile="$wt/.r.json" >/dev/null 2>&1) || true
  [ -f "$wt/.r.json" ] || return 0
  # A file that can't load on base (it imports a module the head adds) has no assertions: count it as one red.
  jq -r '.testResults[]? | (.name | sub(".*/(?<p>tests/.*)"; "\(.p)")) as $f
    | if (.assertionResults | length) == 0 and .status == "failed"
      then [$f, "(whole file fails on base: \(.message // "" | split("\n")[0]))", "failed"]
      else .assertionResults[] | [$f, .fullName, .status] end | @tsv' "$wt/.r.json"
  rm -f "$wt/.r.json"
}

before=$(names "$base" | cut -f1,2 | sort -u) # tests that already existed (base tests on base code)
after=$(names "$head")                         # head tests on base code
red=0
green=0
while IFS=$'\t' read -r f n s; do
  [ -n "$f" ] || continue
  grep -qxF "$f"$'\t'"$n" <<<"$before" && continue
  if [ "$s" = passed ]; then
    echo "GREEN-ON-BASE  $f › $n"
    green=$((green + 1))
  else
    echo "RED (ok)       $f › $n"
    red=$((red + 1))
  fi
done <<<"$after"

if [ "$green" -gt 0 ] && ! git diff --name-only "$base" "$head" | grep -qv '^tests/'; then
  echo "test-only PR: green-on-base expected"
  green_fails=0
else
  green_fails=$green
fi
echo "base=${base:0:7} head=${head:0:7} new tests: $red red, $green green-on-base"
[ "$green_fails" -eq 0 ]
