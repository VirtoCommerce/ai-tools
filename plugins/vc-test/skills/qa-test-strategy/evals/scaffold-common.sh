#!/usr/bin/env bash
# Shared scaffold for the qa-test-strategy eval cases. It runs (unsandboxed, as the operator) in the eval's working
# directory, which is the agent's RUN_DIR. The eval sandbox lets the agent read only this skill's folder, minus evals/,
# while the skill's scripts import the rest of the vc-test plugin — so a copy of the plugin goes into the workspace,
# with the one npm package those scripts load. The case's fixture bundle is copied in beside it.
set -euo pipefail
case_dir="$1"
plugin="$(cd "$case_dir/../../../.." && pwd)"
mkdir -p ./vc-test
(cd "$plugin" && tar --exclude='./evals' --exclude='*/evals' --exclude='./node_modules' -cf - .) | (cd ./vc-test && tar -xf -)
dotenv="$(cd "$plugin" && node -p "require('path').dirname(require.resolve('dotenv/package.json'))")"
mkdir -p ./vc-test/node_modules && cp -r "$dotenv" ./vc-test/node_modules/dotenv
cp "$case_dir/bundle.json" ./bundle.json
