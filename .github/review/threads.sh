#!/usr/bin/env bash
# For the other scripts: all threads of the pull request on lines of code, with the id of their first comment.

list_threads() {
  # The variables are those of GraphQL
  # shellcheck disable=SC2016
  gh api graphql --paginate --slurp --field owner="${REPOSITORY%/*}" --field name="${REPOSITORY#*/}" \
    --field number="$PULL_REQUEST" --raw-field query='
      query($owner: String!, $name: String!, $number: Int!, $endCursor: String) {
        repository(owner: $owner, name: $name) { pullRequest(number: $number) {
          reviewThreads(first: 100, after: $endCursor) {
            pageInfo { hasNextPage endCursor }
            nodes { id isResolved comments(first: 1) { nodes { databaseId } } } } } } }' |
    jq '[.[].data.repository.pullRequest.reviewThreads.nodes[]]'
}
