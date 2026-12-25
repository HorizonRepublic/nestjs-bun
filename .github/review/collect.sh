#!/usr/bin/env bash
# Puts all that a review may know about a pull request into a folder, so that the review itself needs no access to GitHub.
# Needs GH_TOKEN, REPOSITORY, PULL_REQUEST and BASE, a branch of origin.
set -euo pipefail

folder=$1
mkdir -p "$folder"

# From the base, so that a pull request does not change how it is judged; the first one has no other
read_from_base() {
  git show "origin/$BASE:$1" 2> /dev/null || cat "$1"
}

read_from_base REVIEW.md > "$folder/rules.md"
read_from_base .github/review/forms.md > "$folder/forms.md"

gh api "repos/$REPOSITORY/pulls/$PULL_REQUEST" --jq '{title, body}' > "$folder/pull-request.json"

# Anybody may comment here, so strangers are left out: they could turn down a finding or invent one
gh api --paginate --slurp "repos/$REPOSITORY/pulls/$PULL_REQUEST/comments?per_page=100" |
  jq '[.[][]
    | select(.user.login == "github-actions[bot]"
        or (.author_association | IN("OWNER", "MEMBER", "COLLABORATOR")))
    | {id, in_reply_to_id, author: .user.login, path, line, html_url, body}]' > "$folder/comments.json"

gh api --paginate --slurp "repos/$REPOSITORY/issues/$PULL_REQUEST/comments?per_page=100" |
  jq --raw-output '[.[][]
    | select(.user.login == "github-actions[bot]" and (.body | startswith("<!-- review-summary -->")))]
    | last | .body // ""' > "$folder/summary.md"
