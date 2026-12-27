#!/usr/bin/env sh
# Builds wrk from its source, without root: sh scripts/build-wrk.sh [folder, ~/.local by default].
# Needs git, make, perl, unzip and a C compiler; puts the binary into <folder>/bin.
set -eu

version=4.2.0
commit=a211dd5a7050b1f9e8a9870b95513060e72ac4a0
folder=${1:-$HOME/.local}
sources=$(mktemp -d)
trap 'rm -rf "$sources"' EXIT

git clone --quiet --depth 1 --branch "$version" https://github.com/wg/wrk.git "$sources/wrk"

if [ "$(git -C "$sources/wrk" rev-parse HEAD)" != "$commit" ]; then
  echo "wrk $version is not the commit $commit that it was; not building it" >&2
  exit 1
fi

# Without the variable, wrk names itself after the commit or not at all
make -C "$sources/wrk" VER="$version"
mkdir -p "$folder/bin"
cp "$sources/wrk/wrk" "$folder/bin/wrk"

echo "wrk $version is in $folder/bin; add that folder to the PATH."
