#!/usr/bin/env bash
# Delete Neon preview branches whose Git branch no longer exists on GitHub.
# The Vercel Neon integration creates `preview/<git-branch>` per preview deployment
# but never removes it, and the Free plan allows 10 branches per project.
# Usage: scripts/ops/prune-preview-branches.sh          # dry run
#        scripts/ops/prune-preview-branches.sh --apply  # delete
# Needs: neon CLI, gh CLI. The Neon key is proxy-injected (agents/ops.md).
set -euo pipefail

PROJECT_ID="${NEON_PROJECT_ID_OPS:-snowy-glade-83479529}"
REPO="HoloPollock/MagicTracking"
APPLY="${1:-}"

neon branches list --project-id "$PROJECT_ID" --api-key proxy-injected --output json |
  jq -r '(if type == "array" then . else .branches end)[] | select(.default != true) | select(.name | startswith("preview/")) | "\(.id) \(.name)"' |
  while read -r id name; do
    git_branch="${name#preview/}"
    if gh api "repos/$REPO/branches/$git_branch" --silent 2>/dev/null; then
      echo "keep   $name"
    elif [ "$APPLY" = "--apply" ]; then
      neon branches delete "$id" --project-id "$PROJECT_ID" --api-key proxy-injected --output json >/dev/null
      echo "delete $name ($id)"
    else
      echo "would delete $name ($id)"
    fi
  done
