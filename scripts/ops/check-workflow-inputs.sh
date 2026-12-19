#!/usr/bin/env bash
# Fail when a GitHub workflow can print a typed name in its run log (#508).
# The repository is public, so Actions logs are too. GitHub prints a step's `env:` block and its
# script before the script runs, so a personal input passed through `${{ inputs.* }}` is shown
# unmasked even if that step masks it. The safe pattern: the job's first step reads the input from
# "$GITHUB_EVENT_PATH" and emits `::add-mask::`; later steps read it from that file too.
# Usage: scripts/ops/check-workflow-inputs.sh [repo-root]
# Exit 0 and "OK ..." when clean; one "FAIL ..." line per problem and exit 1 otherwise.
# Cases it must catch are in check-workflow-inputs.test.sh; add one there with every new rule.
# Not covered: an `if:` written without `${{ }}` (GitHub doesn't print it), and YAML anchors or
# flow-style (`steps: [...]`) step lists, which report "no steps found" instead of being parsed.
set -uo pipefail
root=${1:-.}
dir=$root/.github/workflows
# Inputs that hold personal data in every workflow, then "<file>:<input>" for ones that only do so
# in one workflow (erase-member's confirm is typed as "erase <team name> / <display name>").
personal='display_name|team_name'
also='erase-member.yml:confirm'
[ -d "$dir" ] || { echo "FAIL no workflows directory at $dir"; exit 1; }
command -v perl > /dev/null || { echo "FAIL perl is not installed"; exit 1; }
shopt -s nullglob
count=0
fail=0
for f in "$dir"/*.yml "$dir"/*.yaml; do
  count=$((count + 1))
  name=${f##*/}
  names=$personal
  for extra in $also; do
    [ "${extra%%:*}" = "$name" ] && names="$names|${extra#*:}"
  done
  out=$(perl -e '
    my ($label, $names, $file) = @ARGV;
    open(my $fh, "<", $file) or do { print "FAIL $label: could not read\n"; exit };
    my $text = do { local $/; <$fh> };
    $text =~ s/\r//g;
    my $read = q{read it from "$GITHUB_EVENT_PATH" after masking};

    # 1. No personal input in a ${{ }} expression, on any line: GitHub expands expressions inside
    #    shell comments too. An expression runs to the first }} outside a quoted string and may span
    #    lines. Names and functions are case-insensitive, and x[\x27name\x27] is the same as x.name.
    while ($text =~ /\$\{\{((?:\x27[^\x27]*\x27|[^\x27])*?)\}\}/gs) {
      my $expr = $1;
      my $line = 1 + (substr($text, 0, $-[0]) =~ tr/\n//);
      $expr =~ s/\[\s*\x27([A-Za-z_][\w-]*)\x27\s*\]/.$1/g;
      $expr =~ s/\x27[^\x27]*\x27/\x27\x27/g;
      my ($hit, $all) = (0, 0);
      while ($expr =~ /(?<![\w-])inputs(?![\w-])(\s*\.\s*([A-Za-z_][\w-]*)|\s*\[)?/gi) {
        if (!defined $1) { $all = 1 }
        elsif (!defined $2) { $hit = "an input chosen by a computed name" }
        elsif ($2 =~ /^(?:$names)$/i) { $hit = "personal input" }
      }
      $all = 1 if $expr =~ /(?<![\w.-])github(?![\w-])(?!\s*\.)/i;
      $all = 1 if $expr =~ /(?<![\w.-])github\s*\.\s*event(?![\w-])(?!\s*\.)/i;
      $hit ||= "a dump of every input" if $all && $expr =~ /(?<![\w-])(?:tojson|join)\s*\(/i;
      print "FAIL $label:$line: $hit in a \${{ }} expression; $read\n" if $hit;
    }

    # 2. A workflow that declares a personal input masks it in the first step of every job.
    #    Comments do not count as masking, and the step must not be conditional.
    exit unless $text =~ /^[ \t]+["\x27]?(?:$names)["\x27]?[ \t]*:/mi;
    my ($job, $state, $indent, @first) = (0, 0, 0);
    for (split /\n/, $text) {
      if (/^\s*steps:\s*(?:#.*)?$/) { $job++; $state = 1; next }
      next if /^\s*(?:#.*)?$/;
      if ($state == 1 && /^(\s*)-(?:\s|$)/) { $indent = length $1; $state = 2; $first[$job] = "$_\n"; next }
      if ($state == 2) {
        /^(\s*)/;
        if (length $1 <= $indent) { $state = 0; next }
        s/\s#.*$//;
        $first[$job] .= "$_\n";
      }
    }
    print "FAIL $label: no steps found\n" unless $job;
    for my $j (1 .. $job) {
      my $step = $first[$j] // "";
      my $ok = $step =~ /::add-mask::/ && $step =~ /GITHUB_EVENT_PATH/
        && $step !~ /^\s*(?:-\s+)?(?:if|continue-on-error)\s*:/m;
      print "FAIL $label: job $j: the first step must read the typed names from "
        . "\"\$GITHUB_EVENT_PATH\" and ::add-mask:: them, unconditionally\n" unless $ok;
    }
  ' "$name" "$names" "$f") || out="FAIL $name: could not check"
  [ -z "$out" ] || { printf '%s\n' "$out"; fail=1; }
done
[ "$count" -gt 0 ] || { echo "FAIL no workflow files in $dir"; fail=1; }
[ "$fail" = 0 ] || exit 1
echo "OK $count workflows: no personal input reaches a run log unmasked"
