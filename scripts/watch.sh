#!/usr/bin/env bash
# Looks at the official rates and sources, and opens an issue when a person must read something.
# Nobody hears about it otherwise. Needs GH_TOKEN.
set -uo pipefail

report=$(mktemp)
changed=no
unread=no
for check in check-rates check-sources; do
  node "scripts/$check.ts" >> "$report" 2>&1
  case $? in
    0) ;;
    1) changed=yes ;;
    *) unread=yes ;;
  esac
done
cat "$report"

open_issue() { # title, body
  if gh issue list --state open --label watch --json title --jq '.[].title' | grep -Fxq "$1"; then
    echo "Already open: $1"
  else
    gh issue create --title "$1" --body "$2" --label watch --assignee "${WATCH_ASSIGNEE:?}"
  fi
}

if [ "$changed" = yes ]; then
  open_issue "An official rate or source changed" "$(printf 'Read the source, then follow docs/project/tax-rules.md.\n\n```\n%s\n```' "$(cat "$report")")" || exit 1
fi
if [ "${WATCH_MONTH:-$(date +%m)}" = 01 ]; then
  open_issue "Read the finance act of $(date +%Y)" "Look for changes of VAT, electronic invoicing and e-reporting in the finance act, and in the external specifications of the administration. Then follow docs/project/tax-rules.md." || exit 1
fi
# A red run, without an issue: the next one may work.
[ "$unread" = no ]
