#!/usr/bin/env bash
here="$(cd "$(dirname "$0")" && pwd)"
exec node "$here/../scaffold.mjs" "$here"
