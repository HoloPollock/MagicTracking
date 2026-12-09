#!/usr/bin/env bash
# Mechanical team rules (agents/README.md §6, CLAUDE.md), checked in CI so QA doesn't have to.
# Inputs (env): HEAD_REF, BASE_SHA, HEAD_SHA, PR_BODY, PR_LABELS (JSON array of names), PR_DRAFT (true/false).
# With no HEAD_REF (a push), only the repo-wide checks run.
set -uo pipefail

fail=0
err() { echo "::error::$1"; fail=1; }

# CLAUDE.md: API routes live in server/api/; a top-level api/ folder breaks Vercel (#62).
if [ -e api ]; then err "Top-level api/ exists. API routes belong in server/api/ (CLAUDE.md, #62)."; fi

if [ -z "${HEAD_REF:-}" ]; then exit "$fail"; fi

lane=""
case "$HEAD_REF" in
  claude/fe-*) lane=fe ;;
  claude/be-*) lane=be ;;
  claude/ops-*) lane=ops ;;
  claude/design-*) lane=design ;;
esac

# At most one status:* label (README §2).
n_status="$(printf '%s' "${PR_LABELS:-[]}" | jq '[.[] | select(startswith("status:"))] | length')"
if [ "$n_status" -gt 1 ]; then err "PR has $n_status status:* labels; it should have one (README §2)."; fi

if [ -z "$lane" ]; then
  echo "Not a lane branch ($HEAD_REF): only repo-wide checks apply."
  exit "$fail"
fi

# Lane PRs never touch owner-only paths (README §5, §6).
owner_only="$(git diff --name-only "$BASE_SHA...$HEAD_SHA" |
  grep -E '^(agents/|CLAUDE\.md$|\.github/|\.claude/|scripts/agents/)' || true)"
if [ -n "$owner_only" ]; then
  err "Lane PR changes owner-only paths (README §5). Only the owner changes these:"
  printf '  %s\n' $owner_only
fi

if [ "${PR_DRAFT:-false}" = "true" ]; then
  echo "Draft PR: body checks run when it is marked ready."
  exit "$fail"
fi

body="${PR_BODY:-}"
need() { printf '%s\n' "$body" | grep -qE "^## $1" || err "PR body is missing the '## $1' section ($2)."; }

printf '%s\n' "$body" | head -n 3 | grep -q '🤖 \[' || err "PR body doesn't start with the agent tag, e.g. '🤖 [Dev-BE]' (README §3)."
need "Summary" "README §6"
need "Pre-ready checklist" "mt-pre-ready skill"
case "$lane" in
  fe | be)
    printf '%s\n' "$body" | grep -qiE '(closes|fixes|resolves) #[0-9]+' || err "PR body has no 'Closes #<issue>' (README §6)."
    need "Ponytail review" "README §6a"
    ;;
  ops | design)
    printf '%s\n' "$body" | grep -qE '#[0-9]+' || err "PR body doesn't reference its issue, e.g. 'Closes #12' or 'Part of #12' (README §6)."
    ;;
esac
[ "$lane" = fe ] && need "Vue expert review" "dev-frontend.md"

# Before/after screenshots for visible changes (owner request, Dec 8).
if [ "$lane" = fe ] || [ "$lane" = design ]; then
  visible="$(git diff --name-only "$BASE_SHA...$HEAD_SHA" | grep -E '^(src/.*\.(vue|css)|index\.html|design/mockups/.*\.html|design/tokens\.css|design/components\.css)$' || true)"
  [ -n "$visible" ] && need "Before / after" "dev-frontend.md, designer.md"
fi

if [ "$fail" -eq 0 ]; then echo "Team rules: all checks pass."; fi
exit "$fail"
