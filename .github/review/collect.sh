#!/usr/bin/env bash
# Puts all that a review may know about a pull request into a folder, so that the review itself needs no access to GitHub.
# Needs GH_TOKEN, REPOSITORY, PULL_REQUEST, BASE, a branch of origin, and EVENT, what has happened to the pull request.
set -euo pipefail

folder=$1
mkdir -p "$folder"

# From the base, so that a review judges a change of its own rules by the old ones; the first one has no other
read_from_base() {
  git show "origin/$BASE:$1" 2> /dev/null || cat "$1"
}

read_from_base REVIEW.md > "$folder/rules.md"
read_from_base .github/review/forms.md > "$folder/forms.md"
read_from_base .github/review/prompt.md > "$folder/prompt.md"
read_from_base .github/review/schema.json > "$folder/schema.json"

gh api "repos/$REPOSITORY/pulls/$PULL_REQUEST" --jq '{title, body, author: .user.login}' > "$folder/pull-request.json"

author=$(jq --raw-output .author "$folder/pull-request.json")

# shellcheck source=.github/review/threads.sh
source "$(dirname "$0")/threads.sh"
resolved=$(list_threads | jq '[.[] | select(.isResolved) | .comments.nodes[0].databaseId]')

# Anybody may comment here, so strangers are left out: they could turn down a finding or invent one.
# The author has pushed to this repository, though GitHub may hide that they are a member
gh api --paginate --slurp "repos/$REPOSITORY/pulls/$PULL_REQUEST/comments?per_page=100" |
  jq --arg author "$author" --argjson resolved "$resolved" '[.[][]
    | select((.user.login | IN("github-actions[bot]", $author))
        or (.author_association | IN("OWNER", "MEMBER", "COLLABORATOR")))
    | {id, in_reply_to_id, author: .user.login, path, line, html_url, body,
        resolved: ((.in_reply_to_id // .id) | IN($resolved[]))}]' > "$folder/comments.json"

conversation=$(gh api --paginate --slurp "repos/$REPOSITORY/issues/$PULL_REQUEST/comments?per_page=100")

jq --arg author "$author" '[.[][]
  | select(.user.login == $author or (.author_association | IN("OWNER", "MEMBER", "COLLABORATOR")))
  | {author: .user.login, body}]' <<< "$conversation" > "$folder/conversation.json"

jq --raw-output '[.[][]
  | select(.user.login == "github-actions[bot]" and (.body | startswith("<!-- review-summary -->")))]
  | last | .body // ""' <<< "$conversation" > "$folder/summary.md"

# After a push only what is new, if the last review saw a commit that this one builds on. All of it for a first
# review, a rewritten history, a pull request that was opened again, and new commits mixed with those of the base
last=$(sed -nE '2s/^<!-- reviewed ([0-9a-f]{40}) -->$/\1/p' "$folder/summary.md")
range="origin/$BASE...HEAD"
skip=false

# What the merges between two commits have changed by hand, as in a conflict
show_own_merges() {
  git rev-list --merges "$1..HEAD" "^origin/$BASE" | while read -r merge; do
    git show --remerge-diff --format= "$merge"
  done
}

if [ "$EVENT" = synchronize ] && [ -n "$last" ] && git merge-base --is-ancestor "$last" HEAD 2> /dev/null; then
  if [ "$last" = "$(git rev-parse HEAD)" ]; then
    skip=true
  elif [ -z "$(git rev-list --merges "$last..HEAD")" ]; then
    range="$last...HEAD"
  elif [ -z "$(git rev-list --no-merges "$last..HEAD" "^origin/$BASE")" ] && [ -z "$(show_own_merges "$last")" ]; then
    skip=true
  fi
fi

echo "$range" > "$folder/range"
echo "Reviews $range, skip: $skip"
echo "skip=$skip" >> "$GITHUB_OUTPUT"
