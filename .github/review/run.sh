#!/usr/bin/env bash
# Runs the review and writes its result as JSON. Needs the folder that collect.sh has filled, and BASE.
# It can read the repository and that folder, look at the history, and nothing else: no writing, no network, no GitHub.
set -euo pipefail

folder=$1
result=$2
here=$(dirname "$0")

prompt=$(cat "$here/prompt.md")
prompt=${prompt//'{{FOLDER}}'/"$folder"}
prompt=${prompt//'{{RANGE}}'/"origin/$BASE...HEAD"}
prompt=${prompt//'{{BASE}}'/"origin/$BASE"}

# Without credentials in the environment of the commands it runs
export CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1

claude --print "$prompt" \
  --model claude-opus-5-6 \
  --restricted \
  --strict-mcp-config \
  --permission-mode dontAsk \
  --tools 'Bash,Read,Grep,Glob,Skill,Agent' \
  --allowedTools 'Read,Grep,Glob,Skill,Agent,Bash(git diff *),Bash(git log *),Bash(git show *),Bash(git blame *),Bash(git status *),Bash(git merge-base *),Bash(git rev-parse *)' \
  --add-dir "$folder" \
  --output-format json \
  --json-schema "$(cat "$here/schema.json")" > "$folder/session.json"

jq --exit-status .structured_output "$folder/session.json" > "$result"
