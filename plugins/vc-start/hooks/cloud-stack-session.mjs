#!/usr/bin/env node
// SessionStart hook, Claude Code cloud sessions only: prepare the VM for a start-local 2.0 stack.
//
// Starts `dockerd` and waits for it (the environment snapshot keeps files, not processes, and a
// `--cloud` follow-up restarts the VM), then writes `/work/ca.yml`, the compose override that makes
// the platform container trust the agent proxy's CA. Installing and starting the stack stays in the
// routine prompt (`remote` skill). Outside a cloud session (`CLAUDE_CODE_REMOTE` unset) it
// does nothing, so a local install of the plugin is harmless.

import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, openSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const CA_OVERRIDE_FILE = '/work/ca.yml';
const CA_OVERRIDE = `services:
  vc-platform-web:
    environment:
      - SSL_CERT_FILE=/usr/local/share/ca-certificates/ccr-proxy.crt
    volumes:
      - /root/.ccr/ca-bundle.crt:/usr/local/share/ca-certificates/ccr-proxy.crt:ro
`;
const DOCKERD_LOG = '/tmp/dockerd.log';
const DOCKERD_WAIT_SECONDS = 60;
const DOCKERD_POLL_MILLISECONDS = 2000;

function dockerReady() {
  return spawnSync('docker', ['info'], { stdio: 'ignore' }).status === 0;
}

function dockerdInstalled() {
  return spawnSync('sh', ['-c', 'command -v dockerd'], { stdio: 'ignore' }).status === 0;
}

async function waitForDocker() {
  const deadline = Date.now() + DOCKERD_WAIT_SECONDS * 1000;
  let ready = dockerReady();
  while (!ready && Date.now() < deadline) {
    await sleep(DOCKERD_POLL_MILLISECONDS);
    ready = dockerReady();
  }
  return ready;
}

// Starts `dockerd` detached from the hook, unless it already answers; returns a status line.
async function startDockerd() {
  let status;
  if (!dockerdInstalled()) {
    status = 'dockerd not installed';
  } else if (dockerReady()) {
    status = 'dockerd already running';
  } else {
    const log = openSync(DOCKERD_LOG, 'a');
    const daemon = spawn('dockerd', [], { stdio: ['ignore', log, log], detached: true });
    daemon.unref();
    if (await waitForDocker()) {
      status = 'dockerd started';
    } else {
      status = `dockerd not ready after ${DOCKERD_WAIT_SECONDS} s (log: ${DOCKERD_LOG})`;
    }
  }
  return status;
}

function writeCaOverride() {
  mkdirSync(dirname(CA_OVERRIDE_FILE), { recursive: true });
  writeFileSync(CA_OVERRIDE_FILE, CA_OVERRIDE, 'utf8');
}

async function main() {
  if (process.env.CLAUDE_CODE_REMOTE === 'true') {
    writeCaOverride();
    const status = `cloud stack: ${await startDockerd()}; ${CA_OVERRIDE_FILE} written`;
    process.stdout.write(
      JSON.stringify({
        systemMessage: status,
        hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: status },
      }) + '\n',
    );
  }
}

await main();
