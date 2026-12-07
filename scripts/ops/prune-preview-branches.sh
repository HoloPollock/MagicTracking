#!/usr/bin/env bash
# Delete Neon preview branches whose Git branch no longer exists on GitHub.
# The Vercel Neon integration creates `preview/<git-branch>` per preview deployment
# but never removes it; each stray branch counts toward the plan's branch limit and storage.
# Usage: scripts/ops/prune-preview-branches.sh          # dry run
#        scripts/ops/prune-preview-branches.sh --apply  # delete
# Needs: neon CLI, gh CLI, jq. The Neon key is proxy-injected (agents/ops.md).
#
# Fail-safe: the Git branch list is fetched once, in full. If that fails for any
# reason (outage, rate limit, auth), the script aborts before deleting anything.
set -euo pipefail

PROJECT_ID="${NEON_PROJECT_ID_OPS:-snowy-glade-83479529}"
REPO="HoloPollock/MagicTracking"
APPLY="${1:-}"

git_branches="$(mktemp)"
trap 'rm -f "$git_branches"' EXIT

page=1
while :; do
  if ! names="$(gh api "repos/$REPO/branches?per_page=100&page=$page" --jq '.[].name')"; then
    echo "ABORT: could not list GitHub branches (page $page); nothing deleted" >&2
    exit 1
  fi
  [ -z "$names" ] && break
  printf '%s\n' "$names" >>"$git_branches"
  page=$((page + 1))
done
if [ ! -s "$git_branches" ]; then
  echo "ABORT: GitHub returned no branches; nothing deleted" >&2
  exit 1
fi

neon branches list --project-id "$PROJECT_ID" --api-key proxy-injected --output json |
  jq -r '(if type == "array" then . else .branches end)[] | select(.default != true) | select(.name | startswith("preview/")) | "\(.id) \(.name)"' |
  while read -r id name; do
    git_branch="${name#preview/}"
    if grep -qxF -- "$git_branch" "$git_branches"; then
      echo "keep   $name"
    elif [ "$APPLY" = "--apply" ]; then
      neon branches delete "$id" --project-id "$PROJECT_ID" --api-key proxy-injected --output json >/dev/null
      echo "delete $name ($id)"
    else
      echo "would delete $name ($id)"
    fi
  done
