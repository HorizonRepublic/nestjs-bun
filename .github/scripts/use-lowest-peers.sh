#!/usr/bin/env bash
# Pins every peer dependency of the packages to the lowest version its range allows, for "bun install" after it.
# Changes package.json, so run it on a copy.
set -euo pipefail

lowest=$(jq --slurp '
  (map(.peerDependencies // {} | to_entries[])
    | map(select(.key | startswith("@nestjs-bun/") | not) | .value |= ltrimstr("^"))) as $peers
  | ($peers[] | select(.key == "@nestjs/core").value) as $nest
  | (map(.devDependencies["@nestjs/core"] // empty) | first) as $installed

  # Packages that are released together with @nestjs/core, such as those only tests use
  | (map(.devDependencies // {} | to_entries[])
    | map(select((.key | startswith("@nestjs/")) and .value == $installed) | .value = $nest)) as $released
  | $released + $peers | from_entries
' libs/*/package.json apps/*/package.json)

echo "$lowest"

package=$(jq --argjson lowest "$lowest" '.overrides = $lowest' package.json)
echo "$package" > package.json
