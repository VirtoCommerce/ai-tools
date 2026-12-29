#!/bin/bash
#
# Setup script of start-remote, the Virto Commerce organization's shared cloud environment
# (Claude Code on the web). It prepares the VM that vc-start's hook and /vc-start:remote expect.
#
# Where it goes: claude.ai/admin-settings > Cloud environments > the environment > "Setup script"
# (paste it, or "Choose file"). Only an organization Owner can edit a shared environment. The
# environment's variables and allowed domains are in ../README.md, "What the environment needs".
#
# How it runs (code.claude.com/docs/en/cloud-environments#setup-scripts):
#   - as root on Ubuntu 24.04, before Claude Code starts in a new session;
#   - Anthropic then snapshots the filesystem and reuses it for later sessions, until this script or the
#     allowed domains change, or after about 7 days. Files survive the snapshot; running processes don't;
#   - keep the whole run under about 5 minutes, or the snapshot isn't built and every session reruns it;
#   - the environment's variables (DOTNET_ROOT, ...) are NOT set yet: export here what a step needs.
#
# What each step works around: ../skills/remote/cloud-routines.md

set -euo pipefail

# ---------------------------------------------------------------------------------------------------
# Serena MCP server (a module repository's .mcp.json starts it).
# ---------------------------------------------------------------------------------------------------
uv tool install serena-agent

# ---------------------------------------------------------------------------------------------------
# .NET 10 SDK: builds the module, runs vc-build, builds the platform from source.
# The image has no .NET 10. The environment variable DOTNET_ROOT=/opt/dotnet points tools at it.
# ---------------------------------------------------------------------------------------------------
curl -sSL https://dot.net/v1/dotnet-install.sh -o /tmp/dotnet-install.sh
bash /tmp/dotnet-install.sh --channel 10.0 --install-dir /opt/dotnet
ln -sf /opt/dotnet/dotnet /usr/local/bin/dotnet

# ---------------------------------------------------------------------------------------------------
# Claude Code plugins, loaded by the environment variable CLAUDE_CODE_PLUGIN_DIRS (cloud-routines.md
# row 6). Cloud sessions don't sync the account's plugins, so the plugin repos are cloned here.
# ---------------------------------------------------------------------------------------------------

# Shallow-clones a GitHub repository. A failed clone is retried without the session's global git
# config (which routes github.com through the GitHub proxy), then only reported: a missing plugin
# must not fail the whole setup.
# An optional third argument names the branch to clone instead of the default one.
clone_plugin_repository() {
  local repository="$1"
  local target_folder="$2"
  local branch_arguments=()
  if [ -n "${3:-}" ]; then
    branch_arguments=(--branch "$3")
  fi
  local url="https://github.com/${repository}.git"

  git clone --quiet --depth 1 "${branch_arguments[@]}" "$url" "$target_folder" \
    || GIT_CONFIG_GLOBAL=/dev/null git clone --quiet --depth 1 "${branch_arguments[@]}" "$url" "$target_folder" \
    || echo "CLONE FAILED: ${repository}"
}

mkdir -p /opt/ccp
cd /opt/ccp
clone_plugin_repository obra/superpowers superpowers &
clone_plugin_repository anthropics/claude-plugins-official official &
clone_plugin_repository anthropics/knowledge-work-plugins kwp &
clone_plugin_repository multica-ai/andrej-karpathy-skills andrej-karpathy-skills &
# Virto Commerce's own marketplace; feat/vc-start until VirtoCommerce/ai-tools#783 (the vc-start plugin) merges.
# CLAUDE_CODE_PLUGIN_DIRS lists its plugins/ folder once: a folder of plugins loads every plugin in it.
clone_plugin_repository VirtoCommerce/ai-tools ai-tools feat/vc-start &
wait

# ---------------------------------------------------------------------------------------------------
# Node 24 + Yarn 4.9.2 (vc-shell apps and Yarn 4 workspaces; the image has Node 22, Yarn 1).
# Links go to /root/.local/bin: it comes before /opt/node22/bin on the session PATH.
# ---------------------------------------------------------------------------------------------------
node_archive=$(
  curl -fsSL https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt \
    | awk '/linux-x64\.tar\.xz$/ { print $2 }'
)
mkdir -p /opt/node24
curl -fsSL "https://nodejs.org/dist/latest-v24.x/${node_archive}" \
  | tar -xJ -C /opt/node24 --strip-components=1

# Node 24 bundles corepack; install it only if a future release stops doing so.
[ -x /opt/node24/bin/corepack ] || /opt/node24/bin/npm install -g corepack
for binary in node npm npx corepack; do
  ln -sf "/opt/node24/bin/${binary}" "/root/.local/bin/${binary}"
done

# Without this, corepack asks before downloading Yarn, which hangs an unattended run.
# The environment variable of the same name covers the sessions.
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
/opt/node24/bin/corepack enable --install-directory /root/.local/bin
/opt/node24/bin/corepack prepare yarn@4.9.2 --activate

# ---------------------------------------------------------------------------------------------------
# npm packages of the ai-tools plugins. Their SessionStart hook (ensure-deps.mjs) installs them when
# node_modules is missing, at every session start; installed here, they are in the snapshot instead.
# Fail-soft, like the clones. PATH: npm's `#!/usr/bin/env node` must find Node 24, not the image's 22.
# ---------------------------------------------------------------------------------------------------
for plugin in vc-fix vc-init vc-test; do
  (cd "/opt/ccp/ai-tools/plugins/${plugin}" \
    && PATH="/opt/node24/bin:$PATH" /opt/node24/bin/npm install --omit=dev --no-audit --no-fund --loglevel=error) \
    || echo "NPM INSTALL FAILED: ${plugin}" &
done
wait

# Plugins loaded from CLAUDE_CODE_PLUGIN_DIRS keep their defaultEnabled: false (vc-secrets, vc-perf,
# vc-test, vc-frontend), and vc-init and vc-fix stay off while vc-secrets is. The user settings turn
# them on; existing settings are kept.
mkdir -p /root/.claude
python3 - <<'PYTHON'
import json
from pathlib import Path

settings_file = Path("/root/.claude/settings.json")
settings = json.loads(settings_file.read_text()) if settings_file.exists() else {}
enabled_plugins = settings.setdefault("enabledPlugins", {})
for plugin in ("vc-secrets", "vc-perf", "vc-test", "vc-frontend"):
    enabled_plugins[f"{plugin}@inline"] = True
settings_file.write_text(json.dumps(settings, indent=2) + "\n")
PYTHON

# ---------------------------------------------------------------------------------------------------
# mkcert for the vc-shell dev server (yarn serve). vite-plugin-mkcert downloads it through
# api.github.com, which the GitHub proxy refuses (cloud-routines.md row 9); the plugin finds a
# binary placed here.
# ---------------------------------------------------------------------------------------------------
mkdir -p /root/.vite-plugin-mkcert
curl -fsSL -o /root/.vite-plugin-mkcert/mkcert \
  https://github.com/FiloSottile/mkcert/releases/download/v1.4.4/mkcert-v1.4.4-linux-amd64
chmod +x /root/.vite-plugin-mkcert/mkcert

# ---------------------------------------------------------------------------------------------------
# start-local prerequisites (VirtoCommerce/start-local 2.0).
# ---------------------------------------------------------------------------------------------------

# PowerShell 7.4+: start-local's scripts are PowerShell.
curl -fsSL -o /tmp/packages-microsoft-prod.deb \
  https://packages.microsoft.com/config/ubuntu/24.04/packages-microsoft-prod.deb
dpkg -i /tmp/packages-microsoft-prod.deb
apt-get update -qq
apt-get install -y -qq powershell

# vc-build: start-local's installer only updates it, and its build step looks it up on PATH.
# Global .NET tools land in /root/.dotnet/tools, which isn't on the session PATH.
export DOTNET_ROOT=/opt/dotnet
dotnet tool install --global VirtoCommerce.GlobalTool
ln -sf /root/.dotnet/tools/vc-build /usr/local/bin/vc-build

# Docker Hub through mirror.gcr.io: Hub answers 429 to the shared egress.
# Only dockerd's config is written here; dockerd itself starts in the session (processes aren't
# snapshotted). Existing settings in daemon.json are kept.
mkdir -p /etc/docker
python3 - <<'PYTHON'
import json
from pathlib import Path

config_file = Path("/etc/docker/daemon.json")
config = json.loads(config_file.read_text()) if config_file.exists() else {}
config["registry-mirrors"] = ["https://mirror.gcr.io"]
config_file.write_text(json.dumps(config, indent=2) + "\n")
PYTHON
