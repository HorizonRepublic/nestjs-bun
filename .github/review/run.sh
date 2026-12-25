#!/usr/bin/env bash
# Runs the review and writes its result as JSON. Needs the folder that collect.sh has filled, and BASE.
# It can read the repository and that folder, look at the history, and nothing else: no writing, no network, no GitHub.
set -euo pipefail

folder=$1
result=$2
session="$folder/session.json"

prompt=$(cat "$folder/prompt.md")
prompt=${prompt//'{{FOLDER}}'/"$folder"}
prompt=${prompt//'{{RANGE}}'/"$(cat "$folder/range")"}
prompt=${prompt//'{{BASE}}'/"origin/$BASE"}

# Read, Grep and Glob are not among the allowed tools on purpose: without a rule they work in the repository and in
# that folder only, with one they would open any file of the runner.
# The refused forms of git write a file, or read one outside of the repository; git also takes shortened options.
# git blame is not allowed at all: several of its options print the file they are given.
# The variable keeps credentials from the commands it runs. It also sets the permission mode, in which all that is not allowed
# below is refused, as nobody is there to ask
export CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1

# The skill would otherwise go on in the background, and its report could be lost
export CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1

claude --print "$prompt" \
  --model claude-opus-5-6 \
  --restricted \
  --strict-mcp-config \
  --tools 'Bash,Read,Grep,Glob,Skill,Agent' \
  --allowedTools 'Skill,Agent,Bash(git diff *),Bash(git log *),Bash(git show *),Bash(git status *),Bash(git merge-base *),Bash(git rev-parse *)' \
  --disallowedTools 'Read(//proc/**),Bash(git * --ou*),Bash(git * --no-i*),Bash(git * -*=/*),Bash(git * -*=~*),Bash(git * /*),Bash(git * ~*),Bash(git * *../*)' \
  --add-dir "$folder" \
  --output-format json \
  --json-schema "$(cat "$folder/schema.json")" > "$session" || failed=yes

if [ -n "${failed:-}" ] || ! jq --exit-status .structured_output "$session" > "$result"; then
  echo 'The review has no result:' >&2
  jq '{subtype, api_error_status, terminal_reason, error: (if .is_error then .result[0:300] else null end)}' "$session" >&2 || true
  exit 1
fi

jq --raw-output '"Cost at API prices: \(.total_cost_usd) USD, turns: \(.num_turns)"' "$session"

# Before the upload, as anybody can download an artifact of a public repository
"$(dirname "$0")/refuse-tokens.sh" "$result"

if [ -n "${CLAUDE_CODE_OAUTH_TOKEN:-}" ] && grep --quiet --fixed-strings "$CLAUDE_CODE_OAUTH_TOKEN" "$result"; then
  echo 'The result holds the token of the review.' >&2
  exit 1
fi
