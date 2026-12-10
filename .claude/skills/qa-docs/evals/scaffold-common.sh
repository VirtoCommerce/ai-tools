#!/usr/bin/env bash
# Shared scaffold for the qa-docs eval cases. It runs (unsandboxed, as the operator) in the eval's working
# directory, which is the agent's RUN_DIR. The case's recorded run folder, ticket and any other input live in
# the case's fixture/ and are copied in; the agent never reads evals/ itself.
set -euo pipefail
case_dir="$1"
(cd "$case_dir/fixture" && tar -cf - .) | tar -xf -
