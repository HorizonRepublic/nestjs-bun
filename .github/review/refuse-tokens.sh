#!/usr/bin/env bash
# Fails when a file holds what looks like a whole token; the beginning of one, as in a text about tokens, is fine.
set -euo pipefail

if grep --quiet --extended-regexp '(sk-ant-|gh[oprsu]_|github_pat_)[A-Za-z0-9_-]{20}' "$1"; then
  echo 'The result holds something that looks like a token, so it goes nowhere.' >&2
  exit 1
fi
