#!/bin/sh
set -eu

BUNDLER_URL="${BUNDLER_URL:-https://localhost}"

# Each bundle in the monitor's build mode (?build): minified as a whole, and the shaders of a
# [glsl] module stripped of their comments and whitespace.
build_bundle() {
  unit="$1"
  output="$2"
  temp_dir=$(mktemp -d "${TMPDIR:-/tmp}/enge-bundle.XXXXXX")
  trap 'rm -rf "$temp_dir"' EXIT INT TERM

  curl --insecure --fail --silent --show-error \
    "$BUNDLER_URL/bundle/$unit?build" \
    -o "$temp_dir/bundle.gz"
  gzip -t "$temp_dir/bundle.gz"
  gzip -dc "$temp_dir/bundle.gz" > "$temp_dir/bundle.js"
  test -s "$temp_dir/bundle.js"
  mv "$temp_dir/bundle.js" "$output"

  trap - EXIT INT TERM
  rm -rf "$temp_dir"
}

# What is built, and into which file, is in build.json: the code editor's ⚒ builds from it too.
node -e '
  for (const [file, id] of Object.entries(JSON.parse(require("fs").readFileSync("build.json", "utf8")))) {
    const [, plugin, name] = /^\[([a-z]+)\](.+)$/.exec(id) ?? [, "unit", id];
    console.log(`${plugin}/${name} ${file}`);
  }
' | while read -r unit output; do
  build_bundle "$unit" "$output"
done
