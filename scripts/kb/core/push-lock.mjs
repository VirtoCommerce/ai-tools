// ONE PUSH PER QUEUE AT A TIME. The Stop hook starts a detached push at the end of a turn and used to
// look at nothing first: on 2026-12-24 ten of them ran side by side over one queue, 2-3 GB each.
// The lock is a file beside the queue naming its holder; a holder that died, or is older than any real
// push, does not hold it.

import { mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { queueDir } from './queue.mjs';

export const PUSH_LOCK_MAX_MS = 10 * 60 * 1000;
export const pushLockPath = (env = process.env) => join(queueDir(env), 'push.lock');

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; }
}

/** The pid of the push that holds the queue now, or null. */
export function pushRunning(env = process.env, now = Date.now()) {
  const path = pushLockPath(env);
  let age;
  try { age = now - statSync(path).mtimeMs; } catch { return null; }
  if (age > PUSH_LOCK_MAX_MS) return null;
  let pid = NaN;
  try { pid = Number(readFileSync(path, 'utf8')); } catch { return null; }
  // Created a moment ago and not written yet: somebody is taking it.
  if (!pid) return age < 5000 ? -1 : null;
  return alive(pid) ? pid : null;
}

/** Take the lock: a release function, or null when another push holds it or the lock cannot be written. */
export function takePushLock(env = process.env) {
  const path = pushLockPath(env);
  try { mkdirSync(queueDir(env), { recursive: true }); } catch { return null; }
  for (let i = 0; i < 2; i += 1) {
    try {
      writeFileSync(path, String(process.pid), { flag: 'wx' });
      return () => {
        try { if (Number(readFileSync(path, 'utf8')) === process.pid) unlinkSync(path); } catch { /* taken over or gone */ }
      };
    } catch (err) {
      if (err.code !== 'EEXIST') return null;
      if (pushRunning(env) !== null) return null;
      try { unlinkSync(path); } catch { /* another push cleared it first */ }
    }
  }
  return null;
}
