#!/usr/bin/env bash
# Posts the result of a review: a comment on a line for each finding, and one summary that every review updates.
# Needs GH_TOKEN, REPOSITORY, PULL_REQUEST and COMMIT. With DRY_RUN set, it prints what it would post.
set -euo pipefail

result=$1
marker='<!-- review-summary -->'
pull="repos/$REPOSITORY/pulls/$PULL_REQUEST"
issue="repos/$REPOSITORY/issues/$PULL_REQUEST"

if grep --quiet --extended-regexp 'sk-ant-|gh[oprsu]_[A-Za-z0-9]{20}|github_pat_' "$result"; then
  echo 'The result holds something that looks like a token, so nothing is posted.' >&2
  exit 1
fi

post() {
  if [ -n "${DRY_RUN:-}" ]; then
    jq --raw-output '"\n===== \(.path // "summary"):\(.line // "")\n\(.body)"' >&2
    echo "https://github.com/$REPOSITORY/pull/$PULL_REQUEST#dry-run"
  else
    gh api --method "$1" "$2" --input - --jq .html_url
  fi
}

summary=$(jq --raw-output .summary "$result")
elsewhere=''

while IFS= read -r finding; do
  # The facts for tools, invisible to readers
  finding=$(jq --compact-output --arg commit "$COMMIT" '.body += "\n\n<!-- finding "
      + ({id, severity, category, existing, path, line, commit: $commit} | tojson) + " -->"' <<< "$finding")
  id=$(jq --raw-output .id <<< "$finding")
  url=''

  # GitHub takes comments only on lines of the diff, and tells by an error which are not
  if jq --exit-status '.line != null' <<< "$finding" > /dev/null; then
    url=$(jq --arg commit "$COMMIT" '{commit_id: $commit, path, line, side: "RIGHT", body}
        + (if .startLine != null and .startLine < .line then {start_line: .startLine, start_side: "RIGHT"} else {} end)' \
      <<< "$finding" | post POST "$pull/comments") || url=''
  fi

  if [ -z "$url" ]; then
    url=$(jq --raw-output --arg blob "https://github.com/$REPOSITORY/blob/$COMMIT" \
      '"\($blob)/\(.path)\(if .line then "#L\(.line)" else "" end)"' <<< "$finding")
    elsewhere+=$(jq --raw-output '"\n\n<details>\n<summary>\(.id) · \(.path)</summary>\n\n\(.body)\n\n</details>"' <<< "$finding")
  fi

  summary=${summary//"{{$id}}"/"$url"}
done < <(jq --compact-output '.findings[]' "$result")

if [ -n "$elsewhere" ]; then summary+=$'\n\n**Outside of the changed lines**'"$elsewhere"; fi

# Says no more than that: a hint in public would show where to look
if jq --exit-status .withheld "$result" > /dev/null; then
  summary+=$'\n\n**Run the review locally before the merge.**'
fi

last=$(gh api --paginate --slurp "$issue/comments?per_page=100" |
  jq --arg marker "$marker" '[.[][]
    | select(.user.login == "github-actions[bot]" and (.body | startswith($marker))) | .id] | last // empty')

body=$(jq --null-input --arg body "$marker"$'\n'"$summary" '{body: $body}')

if [ -n "$last" ]; then
  post PATCH "repos/$REPOSITORY/issues/comments/$last" <<< "$body"
else
  post POST "$issue/comments" <<< "$body"
fi
