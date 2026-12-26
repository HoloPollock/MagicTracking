#!/usr/bin/env bash
# Prints the shared Claude usage allowance as "5h=<x> 7d=<y> resets=<UTC>", or "unknown".
# Used by agents/README.md §8a. It sends one tiny Haiku request (about $0.001); the
# reply's rate_limit_event carries the account-wide windows. Never call it in a loop.
# With no 5-hour window open, the event has only the weekly one: that prints 5h=0 resets=none.
#
# The child CLI is isolated from the calling session: the unset variables stop it
# attaching to this session's remote ingress or messaging socket, and the flags stop
# it loading this repo's settings, hooks, plugins, MCP servers and tools, and from
# writing a transcript. Any failure prints "unknown" rather than a wrong number.
set -o pipefail
command -v claude >/dev/null && command -v jq >/dev/null || { echo unknown; exit 0; }
out=$(cd /tmp && env -u CLAUDECODE -u CLAUDE_CODE_REMOTE_SDK_URL -u SESSION_INGRESS_URL \
  -u CLAUDE_CODE_MESSAGING_SOCKET -u CLAUDE_CODE_TEE_SDK_STDOUT -u CLAUDE_CODE_CHILD_SESSION \
  timeout 90 claude -p ok --model haiku --output-format stream-json --verbose --max-turns 1 \
  --tools "" --no-session-persistence --strict-mcp-config --setting-sources "" 2>/dev/null \
  | jq -r 'select(.type=="rate_limit_event") | .rate_limit_info.unifiedWindows
      | select(.seven_day)
      | "5h=\(.five_hour.utilization // 0) 7d=\(.seven_day.utilization) resets=\(.five_hour.resetsAt | if . then todate else "none" end)"' \
  | tail -n 1)
echo "${out:-unknown}"
