#!/usr/bin/env bash
# Posts the result of a review: a comment on a line for each finding, and one summary that every review updates.
# Needs GH_TOKEN, REPOSITORY, PULL_REQUEST and COMMIT. With DRY_RUN set, it prints what it would post.
# It may run again after a failure: what is posted already stays as it is.
set -euo pipefail

result=$1
marker='<!-- review-summary -->'
pull="repos/$REPOSITORY/pulls/$PULL_REQUEST"
issue="repos/$REPOSITORY/issues/$PULL_REQUEST"

"$(dirname "$0")/refuse-tokens.sh" "$result"

post() {
  if [ -n "${DRY_RUN:-}" ]; then
    jq --raw-output '"\n===== \(.path // "summary"):\(.line // "")\n\(.body)"' >&2
    echo "https://github.com/$REPOSITORY/pull/$PULL_REQUEST#dry-run"
  else
    gh api --method "$1" "$2" --input - --jq .html_url
  fi
}

list_own() {
  gh api --paginate --slurp "$1/comments?per_page=100" | jq '[.[][] | select(.user.login == "github-actions[bot]")]'
}

# A comment on the line of a finding; nothing when GitHub says that the line is not in the diff
post_on_line() {
  local errors url
  errors=$(mktemp)

  if url=$(jq --arg commit "$COMMIT" '{commit_id: $commit, path, line, side: "RIGHT", body}
      + (if .startLine != null and .startLine < .line then {start_line: .startLine, start_side: "RIGHT"} else {} end)' \
    <<< "$1" | post POST "$pull/comments" 2> "$errors"); then
    cat "$errors" >&2
    echo "$url"
  elif ! grep --quiet 'HTTP 422' "$errors"; then
    cat "$errors" >&2

    return 1
  fi
}

posted=$(list_own "$pull")
last=$(list_own "$issue" | jq --arg marker "$marker" '[.[] | select(.body | startswith($marker))] | last // {}')
summary=$(jq --raw-output .summary "$result")
elsewhere=''

while IFS= read -r finding; do
  # The facts for tools, invisible to readers
  finding=$(jq --compact-output --arg commit "$COMMIT" '.body += "\n\n<!-- finding "
      + ({id, severity, category, existing, path, line, commit: $commit} | tojson) + " -->"' <<< "$finding")

  id=$(jq --raw-output .id <<< "$finding")

  url=$(jq --raw-output --arg id "\"id\":\"$id\"" --arg commit "\"commit\":\"$COMMIT\"" \
    '[.[] | select(.body | contains($id) and contains($commit)) | .html_url] | first // empty' <<< "$posted")

  if [ -z "$url" ] && jq --exit-status '.line != null' <<< "$finding" > /dev/null; then
    url=$(post_on_line "$finding")
  fi

  if [ -z "$url" ]; then
    url=$(jq --raw-output --arg blob "https://github.com/$REPOSITORY/blob/$COMMIT" \
      '"\($blob)/\(.path)\(if .line then "#L\(.line)" else "" end)"' <<< "$finding")

    elsewhere+=$(jq --raw-output '"\n\n<!-- outside \(.id) -->\n<details>\n<summary>\(.id) · \(.path)</summary>\n\n\(.body)\n\n</details>\n<!-- /outside -->"' <<< "$finding")
  fi

  summary=${summary//"{{$id}}"/"$url"}
done < <(jq --compact-output '.findings[]' "$result")

# Findings without a comment of their own live only in the summary: those still in its table keep their text
elsewhere+=$(jq --raw-output --arg summary "$summary" '[.body // "" | scan("<!-- outside (R[0-9]+) -->([\\s\\S]*?)<!-- /outside -->"; "")
  | select(.[0] as $id | $summary | test("\\| *\($id) *\\|"))
  | "\n\n<!-- outside \(.[0]) -->\(.[1])<!-- /outside -->"] | join("")' <<< "$last")

if [ -n "$elsewhere" ]; then summary+=$'\n\n**Outside of the changed lines**'"$elsewhere"; fi

# Says no more than that: a hint in public would show where to look
if jq --exit-status .withheld "$result" > /dev/null; then
  summary+=$'\n\n**Run the review locally before the merge.**'
fi

body=$(jq --null-input --arg body "$marker"$'\n'"$summary" '{body: $body}')
id=$(jq --raw-output '.id // empty' <<< "$last")

if [ -n "$id" ]; then
  post PATCH "repos/$REPOSITORY/issues/comments/$id" <<< "$body"
else
  post POST "$issue/comments" <<< "$body"
fi
