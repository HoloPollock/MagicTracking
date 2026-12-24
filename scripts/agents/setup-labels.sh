#!/usr/bin/env bash
# Creates or updates the board labels described in agents/README.md §2.
# Usage: scripts/agents/setup-labels.sh [owner/repo]   (needs an authenticated `gh`)
set -euo pipefail
repo="${1:-HoloPollock/MagicTracking}"

labels=(
  "status:blocked|b60205|Has an open dependency"
  "status:needs-design|d4c5f9|Needs a mockup before development"
  "status:ready|0e8a16|Fully specified; the lane's agent may claim it"
  "status:in-progress|fbca04|Claimed by the lane's agent"
  "status:in-review|1d76db|PR open and ready for QA"
  "status:changes-requested|e99695|QA sent the PR back"
  "status:needs-owner|d93f0b|Waiting on an owner decision"
  "lane:frontend|5319e7|Dev Frontend agent"
  "lane:backend|0052cc|Dev Backend agent"
  "lane:design|c2e0c6|Designer agent"
  "lane:ops|006b75|Ops (Vercel) agent"
  "ask:frontend|fef2c0|Starts Dev Frontend's next shift for this issue"
  "ask:backend|fef2c0|Starts Dev Backend's next shift for this issue"
  "ask:design|fef2c0|Starts the Designer's next shift for this issue"
  "ask:ops|fef2c0|Starts Ops's next shift for this issue"
  "type:feature|a2eeef|New behaviour"
  "type:bug|d73a4a|Something is broken"
  "type:chore|ededed|Tooling, refactor, housekeeping"
  "type:spike|f9d0c4|Investigation that ends in a written recommendation"
  "release:P0|000000|PRODUCT_DESIGN.md P0"
  "release:P0.5|555555|PRODUCT_DESIGN.md P0.5"
  "release:P1|999999|PRODUCT_DESIGN.md P1 and later"
  "priority:urgent|b60205|Take before anything else"
  "board|0e8a16|Pinned owner summary issue"
  "handoff|bfdadc|Per-agent handoff note (README §8b)"
  "owner-todo|d93f0b|Pinned list of everything that needs the owner (README §4)"
  "from:auditor|5319e7|Problem found by the Auditor agent"
  "from:security|b60205|Finding or open question from the Security Auditor agent"
  "from:launch|0b5394|Gap blocking go-live, found by the Launch Auditor agent"
  "launch|1d76db|The Launch Auditor's Launch readiness go/no-go issue"
  "report|c5def5|Auditor weekly report"
  "escaped-defect|b60205|Bug found in code QA had already merged"
)

for entry in "${labels[@]}"; do
  IFS='|' read -r name color description <<<"$entry"
  if gh api "repos/$repo/labels" -f name="$name" -f color="$color" -f description="$description" >/dev/null 2>&1; then
    echo "created  $name"
  else
    gh api -X PATCH "repos/$repo/labels/${name//:/%3A}" -f color="$color" -f description="$description" >/dev/null
    echo "updated  $name"
  fi
done
