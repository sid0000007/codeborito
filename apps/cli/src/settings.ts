import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

/** Only these keys are read from the project's .env files; nothing else is loaded. */
const KEY = /^(CODEBORITO_|OPENROUTER_|LLM_)/;

/**
 * codeborito's settings: the project's `.env.local` and `.env` (only CODEBORITO_*, OPENROUTER_*
 * and LLM_* keys), overridden by the shell environment.
 */
export function loadSettings(
  projectRoot: string,
  shell: NodeJS.ProcessEnv = process.env,
): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const file of ['.env', '.env.local']) {
    const path = join(projectRoot, file);
    if (!existsSync(path)) continue;
    for (const [k, v] of Object.entries(parseEnv(readFileSync(path, 'utf8'))))
      if (KEY.test(k)) out[k] = v;
  }
  for (const [k, v] of Object.entries(shell)) if (KEY.test(k) && v !== undefined) out[k] = v;
  return out;
}
