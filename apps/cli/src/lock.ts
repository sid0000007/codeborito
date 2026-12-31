import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/**
 * One codeborito per project: the embedded database allows a single process. Returns the URL
 * of the running one instead of a lock when another is alive.
 */
export function acquireLock(
  dataDir: string,
  url: string,
): { release(): void } | { runningAt: string } {
  const file = join(dataDir, 'cli.lock');
  if (existsSync(file)) {
    try {
      const held = JSON.parse(readFileSync(file, 'utf8')) as { pid: number; url: string };
      if (held.pid !== process.pid && alive(held.pid)) return { runningAt: held.url };
    } catch {
      // unreadable: stale
    }
  }
  writeFileSync(file, JSON.stringify({ pid: process.pid, url }));
  return { release: () => rmSync(file, { force: true }) };
}
