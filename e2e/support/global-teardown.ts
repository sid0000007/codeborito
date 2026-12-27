import { existsSync, rmSync } from 'node:fs';
import { FIXTURE_FILE, databaseUrl, readFixture } from './env';
import { cleanup } from './seed';

export default async function globalTeardown() {
  if (!existsSync(FIXTURE_FILE)) return;
  await cleanup(databaseUrl(), readFixture());
  rmSync(FIXTURE_FILE);
}
