#!/usr/bin/env bash
# Looks at the official rates and sources, and opens an issue when a person must read something.
# Nobody hears about it otherwise. Needs GH_TOKEN.
set -uo pipefail

status=0

# An issue that is still open must not hide the next change: what is new goes in a comment.
report() { # title, body
  local number known
  number=$(gh issue list --state open --label watch --json number,title \
    --jq "map(select(.title == \"$1\"))[0].number // empty") || return 1
  if [ -z "$number" ]; then
    gh issue create --title "$1" --body "$2" --label watch --assignee "${WATCH_ASSIGNEE:?}"
    return
  fi
  known=$(gh issue view "$number" --json body,comments --jq '.body, .comments[].body') || return 1
  if [[ "${known//$'\r'/}" == *"$2"* ]]; then
    echo "Already in issue $number: $1"
  else
    gh issue comment "$number" --body "$2"
  fi
}

look() { # script, title
  local output code
  output=$(node "scripts/$1.ts" 2>&1)
  code=$?
  echo "$output"
  case $code in
    0) ;;
    1)
      report "$2" "Read the source, then follow docs/project/tax-rules.md.

\`\`\`
$output
\`\`\`" || status=1
      ;;
    # A red run, without an issue: the next one may work.
    *) status=1 ;;
  esac
}

look check-rates "A standard VAT rate is not the official one"
look check-sources "An official source moved"

if [ "${WATCH_MONTH:-$(date +%m)}" = 01 ]; then
  report "Read the finance act of $(date +%Y)" \
    "Look for changes of VAT, electronic invoicing and e-reporting in the finance act, and in the external specifications of the administration. Then follow docs/project/tax-rules.md." ||
    status=1
fi
exit "$status"
