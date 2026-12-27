#!/usr/bin/env bash
# Pins every peer dependency of the packages to the lowest version its range allows, for "bun install" after it.
# Changes package.json and tsconfig.json, so run it on a copy.
set -euo pipefail

lowest=$(jq --slurp --exit-status '
  def lowest: if test("^\\^[0-9]+\\.[0-9]+\\.[0-9]+$") then ltrimstr("^")
    else error("Write a peer range as ^x.y.z, not \(.)") end;

  (map(.peerDependencies // {} | to_entries[] | select(.key | startswith("@nestjs-bun/") | not))
    | group_by(.key)
    | map(if (map(.value) | unique | length) == 1 then .[0]
        else error("The packages need different versions of \(.[0].key)") end)
    | map(.value |= lowest)
    | from_entries) as $peers
  | ($peers["@nestjs/core"] // error("No package has @nestjs/core as a peer")) as $nest

  # Released together with @nestjs/core, though only tests use them
  | (map(.devDependencies["@nestjs/core"] // empty) | first) as $installed
  | (map(.devDependencies // {} | to_entries[]
      | select((.key | startswith("@nestjs/")) and .value == $installed)
      | .value = $nest)
    | from_entries) as $released

  | $released + $peers
' libs/*/package.json apps/*/package.json)

echo "$lowest"

package=$(jq --argjson lowest "$lowest" '.overrides = $lowest' package.json)
echo "$package" > package.json

# The examples of the documentation show the newest versions, also of plugins that need them
references=$(jq 'del(.references[] | select(.path == "./apps/docs/examples"))' tsconfig.json)
echo "$references" > tsconfig.json
