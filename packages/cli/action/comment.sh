#!/usr/bin/env bash
# Lists flows changed by a pull request and, when COMMENT=true, posts or updates one sticky comment
# containing their semantic diff. Inputs arrive only through environment variables.
set -euo pipefail

MARKER='<!-- initfinity-diff -->'
changed=$(git diff --name-only --diff-filter=AM "$BASE_SHA"...HEAD -- '*.fdl' '*.flow' || true)
{
  echo 'changed<<EOF_CHANGED'
  printf '%s\n' "$changed"
  echo 'EOF_CHANGED'
} >> "$GITHUB_OUTPUT"

[ "${COMMENT:-false}" = "true" ] || exit 0

body="$MARKER"$'\n'"## Flow changes"$'\n'
if [ -z "$changed" ]; then
  body+=$'\n'"No flow files changed."
else
  while IFS= read -r file; do
    [ -n "$file" ] || continue
    body+=$'\n'"#### \`$file\`"$'\n'
    old="$WORK/base-$(basename "$file")"
    if git show "$BASE_SHA:$file" > "$old" 2>/dev/null; then
      diff_text=$(initfinity diff "$old" "$file" --format markdown --json | jq -r '.data.text // "Could not compare."')
    else
      diff_text="New file."
    fi
    body+="$diff_text"$'\n'
  done <<< "$changed"
fi

# Update our comment if it exists, otherwise create it.
existing=$(gh api "repos/$REPO/issues/$PR_NUMBER/comments" --paginate --jq ".[] | select(.body | startswith(\"$MARKER\")) | .id" | head -n1 || true)
if [ -n "$existing" ]; then
  gh api --method PATCH "repos/$REPO/issues/comments/$existing" -f body="$body" > /dev/null
else
  gh api --method POST "repos/$REPO/issues/$PR_NUMBER/comments" -f body="$body" > /dev/null
fi
