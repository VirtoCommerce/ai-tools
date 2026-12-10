#!/usr/bin/env bash
here="$(cd "$(dirname "$0")" && pwd)"
exec node "$here/../check.mjs" docs-refuse-not-user-visible
