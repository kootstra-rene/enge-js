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

build_bundle 'unit/enge:page:webgl2' docs/index-webgl2.js
build_bundle 'unit/enge:page:webgl' docs/index.js

build_bundle 'unit/enge:page:webgpu' docs/index-webgpu.js

build_bundle 'web/enge:webgl2-app' docs/enge-webgl2-app.js
