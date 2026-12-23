#!/usr/bin/env bash
# Red-before-green check (#385, #423). Run from the repository root:
#   bash scripts/ops/red-before-green.sh <head> [base]      (base defaults to <head>^)
# QA on a PR checkout: bash scripts/ops/red-before-green.sh HEAD "$(git merge-base origin/main HEAD)"
#
# Runs the head's new, changed, and renamed unit/frontend test files against the base code and reports
# each NEW test (by file and full name): `RED (ok)` fails on base, as it should; `GREEN-ON-BASE` already
# passes before the change; `SKIPPED` never ran (skip/todo), so it proves nothing either way.
# Exit 1 if any test is green on base, unless the diff touches nothing outside tests/** (a test-only PR
# pins existing behaviour, so green-on-base is expected). Exit 2 if the run can't be trusted: a tool is
# missing, Vitest wrote no results, or a test file is missing from the results.
# tests/integration/** is skipped: it needs Postgres. Accepted reasons for a GREEN-ON-BASE test are
# in docs/ops/RUNBOOK.md ("Red-before-green check").
set -euo pipefail
# With pipefail, never pipe into `grep -q`: it exits at the first match, the command before it can die of
# SIGPIPE, and the match then counts as "not found" (#569). Use `grep … >/dev/null`, which reads everything.

die() { echo "red-before-green: $*" >&2; exit 2; }
[ $# -ge 1 ] || die "usage: $0 <head> [base]"
command -v jq >/dev/null || die "jq is not installed"
[ -x node_modules/.bin/vitest ] || die "node_modules/.bin/vitest is missing; run bun install --frozen-lockfile"
head=$(git rev-parse --verify "$1^{commit}")
base=$(git rev-parse --verify "${2:-$1^}^{commit}")

# AMRC: added, modified, renamed, and copied files, so a test moved to a new path is still checked.
changed=$(git diff --name-only --diff-filter=AMRC "$base" "$head" | grep -E '\.test\.ts$' || true)
integration=$(grep -E '^tests/integration/' <<<"$changed" || true)
files=$(grep -vE '^tests/integration/' <<<"$changed" | grep -v '^$' || true)
[ -z "$integration" ] || echo "Skipped (integration, needs Postgres): $(tr '\n' ' ' <<<"$integration")"
[ -n "$files" ] || { echo "No new or changed unit test files."; exit 0; }
# "new<TAB>old" for renamed or copied files, so a moved test keeps its base version and isn't reported as new.
moves=$(git diff --name-status --diff-filter=RC "$base" "$head" | awk -F'\t' '{print $3 "\t" $2}')

tmp=$(cd "$(mktemp -d)" && pwd -P)
wt="$tmp/wt"
cleanup() { git worktree remove --force "$wt" >/dev/null 2>&1 || true; rm -rf "$tmp"; git worktree prune; }
trap cleanup EXIT
git worktree add -q --detach "$wt" "$base"
ln -sfn "$PWD/node_modules" "$wt/node_modules"

# $1 = ref that supplies the test files (base uses a moved file's old path), $2 = output file. Runs
# them on base code and writes "file<TAB>full name<TAB>status". Exits 2 if Vitest wrote no results or a file is missing from them.
names() {
  local f src present=() json="$tmp/r.json"
  : >"$2"
  for f in $files; do
    src=$f
    [ "$1" != "$base" ] || src=$(awk -F'\t' -v f="$f" '$1 == f { print $2 }' <<<"$moves" | grep . || echo "$f")
    mkdir -p "$wt/$(dirname "$f")"
    if git show "$1:$src" >"$wt/$f" 2>/dev/null; then present+=("$f"); else rm -f "$wt/$f"; fi
  done
  [ ${#present[@]} -gt 0 ] || return 0 # never run vitest with no filters (that runs the whole suite)
  rm -f "$json"
  (cd "$wt" && ./node_modules/.bin/vitest run "${present[@]}" --reporter=json --outputFile="$json" >/dev/null 2>&1) || true
  [ -s "$json" ] || die "Vitest wrote no results for $1 test files on base (run it by hand to see why)"
  # A file that can't load on base (it imports a module the head adds) has no assertions: count it as one red.
  jq -r --arg wt "$wt/" '.testResults[] | (.name | ltrimstr($wt)) as $f
    | if (.assertionResults | length) == 0 and .status == "failed"
      then [$f, "(whole file fails on base: \(.message // "" | split("\n")[0]))", "failed"]
      else .assertionResults[] | [$f, .fullName, .status] end | @tsv' "$json" >"$2" ||
    die "could not read Vitest results for $1"
  for f in "${present[@]}"; do
    cut -f1 "$2" | grep -xF "$f" >/dev/null || die "$f has no results on base (not picked up by base's Vitest config?)"
  done
}

names "$base" "$tmp/before" # tests that already existed (base tests on base code)
names "$head" "$tmp/after"  # head tests on base code
red=0
green=0
skipped=0
while IFS=$'\t' read -r f n s; do
  [ -n "$f" ] || continue
  cut -f1,2 "$tmp/before" | grep -xF "$f"$'\t'"$n" >/dev/null && continue
  case "$s" in
    passed)
      echo "GREEN-ON-BASE  $f › $n"
      green=$((green + 1))
      ;;
    failed)
      echo "RED (ok)       $f › $n"
      red=$((red + 1))
      ;;
    *) # skipped, pending, todo, disabled: the test never ran
      echo "SKIPPED ($s)  $f › $n"
      skipped=$((skipped + 1))
      ;;
  esac
done <"$tmp/after"

if [ "$green" -gt 0 ] && ! git diff --name-only "$base" "$head" | grep -v '^tests/' >/dev/null; then
  echo "test-only PR: green-on-base expected"
  green_fails=0
else
  green_fails=$green
fi
echo "base=${base:0:7} head=${head:0:7} new tests: $red red, $green green-on-base, $skipped skipped"
[ "$green_fails" -eq 0 ]
