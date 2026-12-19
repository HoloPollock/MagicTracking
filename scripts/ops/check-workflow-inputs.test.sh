#!/usr/bin/env bash
# Case table for check-workflow-inputs.sh (#508): each case is a clean workflow plus one change, and
# the exit code the check must give. Run: bash scripts/ops/check-workflow-inputs.test.sh
# Prints one line per case; exit 0 when every case matches, 1 otherwise.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
bad=0

clean() { # $1 = file to write
  cat > "$1" << 'YAML'
name: Fixture
on:
  workflow_dispatch:
    inputs:
      target:
        type: choice
      team_name:
        type: string
      display_name:
        type: string
jobs:
  run:
    runs-on: ubuntu-latest
    env:
      TARGET: ${{ inputs.target }}
      LABEL: ${{ format('run-{0}', github.run_id) }}
    steps:
      # Names come from the event file, never through `${{ inputs.* }}`.
      - name: Mask names
        run: |
          for k in team_name display_name; do
            v="$(jq -r ".inputs.$k // \"\"" "$GITHUB_EVENT_PATH")"
            if [ -n "$v" ]; then echo "::add-mask::$v"; fi
          done
      - uses: actions/checkout@v7
      - name: Use
        env:
          SAFE: ${{ github.event.repository.name }}
        run: |
          echo "$TARGET $SAFE"
YAML
}

# expect <exit> <description> <file name> <perl program that edits the file in $_ ('' = no change)>
expect() {
  local want=$1 what=$2 file=$3 edit=$4 dir="$tmp/case/.github/workflows" got
  rm -rf "$tmp/case" && mkdir -p "$dir" && clean "$dir/$file"
  if [ -n "$edit" ]; then
    perl -0pi -e "$edit" "$dir/$file"
    clean "$tmp/clean" && cmp -s "$tmp/clean" "$dir/$file" && { echo "WRONG edit changed nothing  $what"; bad=1; return; }
  fi
  bash "$here/check-workflow-inputs.sh" "$tmp/case" > "$tmp/out" 2>&1
  got=$?
  [ -z "${SHOW:-}" ] || sed "s/^/        /" "$tmp/out"
  if [ "$got" = "$want" ]; then
    echo "ok    exit $got  $what"
  else
    echo "WRONG exit $got (want $want)  $what"
    sed 's/^/        /' "$tmp/out"
    bad=1
  fi
}
env_line() { printf 's/( +)SAFE: .*/$1SAFE: %s/' "$1"; } # replace the safe env value with $1
in_run() { printf 's/( +)echo "\\$TARGET \\$SAFE"/$1%s/' "$1"; } # replace the last script line with $1
no_mask='s/ +- name: Mask names\n.*?(?= +- uses)//s'

# Clean shapes: exit 0.
expect 0 'clean workflow' wf.yml ''
expect 0 'clean workflow, .yaml and CRLF' wf.yaml 's/\n/\r\n/g'
expect 0 'jq read of the event file in a later step' wf.yml "$(in_run 'jq -r .inputs.team_name "\$GITHUB_EVENT_PATH" > \/dev\/null')"
expect 0 'another input with a similar name' wf.yml "$(env_line '\${{ inputs.team_name_length }}')"
expect 0 'the name only inside a quoted string' wf.yml "$(env_line "\\\${{ format('inputs.team_name {0}', inputs.target) }}")"
expect 0 'toJSON of something that holds no inputs' wf.yml "$(env_line '\${{ toJSON(github.event.repository.topics) }}')"
expect 0 'no personal input declared, no mask step' wf.yml "s/ +(team|display)_name:\n +type: string\n//g; $no_mask"

# Rule 1: a personal input in an expression. Exit 1.
expect 1 'step env: inputs.display_name' wf.yml "$(env_line '\${{ inputs.display_name }}')"
expect 1 'github.event.inputs.team_name' wf.yml "$(env_line '\${{ github.event.inputs.team_name }}')"
expect 1 "inputs['team_name']" wf.yml "$(env_line "\\\${{ inputs['team_name'] }}")"
expect 1 "inputs[ 'team_name' ] with spaces" wf.yml "$(env_line "\\\${{ inputs[ 'team_name' ] }}")"
expect 1 "github.event['inputs']['team_name']" wf.yml "$(env_line "\\\${{ github.event['inputs']['team_name'] }}")"
expect 1 'computed input name' wf.yml "$(env_line "\\\${{ inputs[format('{0}_name', 'team')] }}")"
expect 1 'a } before the input: format({0})' wf.yml "$(env_line "\\\${{ format('{0}', inputs.display_name) }}")"
expect 1 'escaped braces in a string before the input' wf.yml "$(env_line "\\\${{ format('{{0}} {0}', inputs.display_name) }}")"
expect 1 'case: inputs.Display_Name' wf.yml "$(env_line '\${{ inputs.Display_Name }}')"
expect 1 'expression split over two lines' wf.yml "$(env_line '\${{ inputs.target ||\n            inputs.team_name }}')"
expect 1 'inline in a run line' wf.yml "$(in_run 'echo "\${{ inputs.team_name }}"')"
expect 1 'shell comment inside a run block' wf.yml "$(in_run '# dbg \${{ inputs.team_name }}')"
expect 1 'job env' wf.yml 's/( +)TARGET: .*/$1TARGET: \${{ inputs.team_name }}/'
expect 1 'toJSON(inputs)' wf.yml "$(env_line '\${{ toJSON(inputs) }}')"
expect 1 'toJson(inputs), other spelling' wf.yml "$(env_line '\${{ toJson( inputs ) }}')"
expect 1 'toJSON(github.event)' wf.yml "$(env_line '\${{ toJSON(github.event) }}')"
expect 1 'toJSON(github)' wf.yml "$(env_line '\${{ toJSON(github) }}')"
expect 1 "join(inputs.*, ',')" wf.yml "$(env_line "\\\${{ join(inputs.*, ',') }}")"
expect 1 'confirm in erase-member.yml' erase-member.yml "$(env_line '\${{ inputs.confirm }}')"
expect 0 'confirm in any other workflow' wf.yml "$(env_line '\${{ inputs.confirm }}')"

# Rule 2: the first step of every job masks. Exit 1.
expect 1 'mask step deleted' wf.yml "$no_mask"
expect 1 'mask step deleted; input declared with a trailing comment' wf.yml "s/display_name:\n/display_name: # typed\n/; $no_mask"
expect 1 'mask step deleted; input declared as a quoted key' wf.yml "s/display_name:/\"display_name\":/; $no_mask"
expect 1 'mask step deleted; erase-member.yml declares only confirm' erase-member.yml "s/team_name:/confirm:/; s/ +display_name:\n +type: string\n//; $no_mask"
expect 1 'a step before the mask step' wf.yml 's/( +)- name: Mask names/$1- uses: actions\/checkout\@v7\n$1- name: Mask names/'
expect 1 'first step only mentions masking in a comment' wf.yml 's/( +)- name: Mask names\n.*?(?= +- uses)/$1- name: Mask names\n$1  # TODO ::add-mask:: from GITHUB_EVENT_PATH\n$1  run: echo hi\n/s'
expect 1 'first step only mentions masking in a trailing comment' wf.yml 's/( +)- name: Mask names\n.*?(?= +- uses)/$1- name: Mask names\n$1  run: echo hi # ::add-mask:: GITHUB_EVENT_PATH\n/s'
expect 1 'mask step is conditional' wf.yml 's/( +)- name: Mask names\n/$1- name: Mask names\n$1  if: false\n/'
expect 1 'second job without a mask step' wf.yml 's/\z/  second:\n    runs-on: ubuntu-latest\n    steps: # none mask\n      -\n        run: echo hi\n/'
expect 1 'steps written in flow style' wf.yml 's/( +)steps:\n.*\z/$1steps: [{ run: echo hi }]\n/s'

# The directory itself.
rm -rf "$tmp/case" && mkdir -p "$tmp/case/.github/workflows"
bash "$here/check-workflow-inputs.sh" "$tmp/case" > /dev/null 2>&1 && { echo 'WRONG exit 0 (want 1)  empty workflows directory'; bad=1; } || echo 'ok    exit 1  empty workflows directory'
bash "$here/check-workflow-inputs.sh" "$tmp/none" > /dev/null 2>&1 && { echo 'WRONG exit 0 (want 1)  missing workflows directory'; bad=1; } || echo 'ok    exit 1  missing workflows directory'

[ "$bad" = 0 ] || { echo 'FAILED: at least one case is wrong'; exit 1; }
echo 'OK every case gave the expected exit code'
