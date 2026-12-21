import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { isSitlBinary } from '@ardudeck/sitl';

const run = promisify(execFile);

/** Children started by this run; the reaper leaves them alone. */
const ownChildren = new Set<number>();

/** Kills the child once ArduDeck is gone, even after a crash or SIGKILL that skips quit cleanup. */
export function bindToAppLifetime(childPid: number | undefined): void {
  if (!childPid) return;
  ownChildren.add(childPid);
  if (process.platform === 'win32') return;
  const script =
    'while kill -0 "$1" 2>/dev/null && kill -0 "$2" 2>/dev/null; do sleep 1; done; ' +
    'kill -0 "$1" 2>/dev/null || kill -9 "$2" 2>/dev/null';
  try {
    const guard = spawn('/bin/sh', ['-c', script, 'ardudeck-child-guard', String(process.pid), String(childPid)], {
      detached: true,
      stdio: 'ignore',
    });
    guard.unref();
  } catch (err) {
    console.warn('[sitl] could not bind child to app lifetime:', err);
  }
}

/** Kills SITL binaries from ArduDeck's own SITL folder left over by an earlier run. */
export async function reapOwnSitl(binaryDir: string): Promise<number> {
  if (process.platform === 'win32' || !binaryDir) return 0;
  try {
    const { stdout } = await run('ps', ['-axo', 'pid=,command=']);
    let killed = 0;
    for (const line of stdout.split('\n')) {
      const m = line.trim().match(/^(\d+)\s+(.*)$/);
      if (!m) continue;
      const pid = Number(m[1]);
      const cmd = m[2]!;
      if (pid === process.pid || ownChildren.has(pid)) continue;
      if (!cmd.startsWith(binaryDir) || !isSitlBinary(cmd)) continue;
      try { process.kill(pid, 'SIGKILL'); killed++; } catch { /* already gone */ }
    }
    if (killed > 0) {
      console.log(`[sitl] reaped ${killed} leftover SITL process(es) from ${binaryDir}`);
      await new Promise((r) => setTimeout(r, 300));
    }
    return killed;
  } catch (err) {
    console.warn('[sitl] leftover reap failed (continuing):', err);
    return 0;
  }
}
