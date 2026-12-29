/**
 * Publishes a tarball to npm, and can run again safely.
 *
 * - The version is not on npm: publishes it, then waits until npm serves the same content.
 * - The version is on npm with the same content: nothing to do.
 * - The version is on npm with other content: fails. Something else was published.
 *
 * Usage: node scripts/publish-package.ts package.tgz [--dry-run]
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';

const [tarball = '', option] = process.argv.slice(2);
const isDryRun = option === '--dry-run';

const manifest = JSON.parse(
  execFileSync('tar', ['-xzOf', tarball, 'package/package.json'], { encoding: 'utf8' }),
) as { name: string; version: string };
const id = `${manifest.name}@${manifest.version}`;
const integrity = `sha512-${createHash('sha512').update(readFileSync(tarball)).digest('base64')}`;

/** Integrity of the version on npm, or `null` when it is certain that it is not there. */
async function published(): Promise<string | null> {
  const url = `https://registry.npmjs.org/${encodeURIComponent(manifest.name)}`;
  const response = await fetch(url, {
    signal: AbortSignal.timeout(20_000),
    headers: { 'cache-control': 'no-cache' },
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`npm answered ${response.status}. Try again later.`);
  const { versions } = (await response.json()) as {
    versions: Record<string, { dist: { integrity: string } }>;
  };
  return versions[manifest.version]?.dist.integrity ?? null;
}

function assertSame(found: string): void {
  if (found === integrity) return;
  throw new Error(`${id} is on npm with other content: ${found} instead of ${integrity}.`);
}

if (manifest.version === '0.0.0') throw new Error('Release Please has not set a version yet.');

const existing = await published();
if (existing) {
  assertSame(existing);
  console.log(`${id} is already on npm, with the same content.`);
} else if (isDryRun) {
  console.log(`${id} would be published, with ${integrity}.`);
} else {
  const { status } = spawnSync('npm', ['publish', tarball, '--access', 'public'], {
    stdio: 'inherit',
  });
  // Even when npm fails, the version may be there: only the registry knows.
  for (let attempt = 1; ; attempt += 1) {
    const found = await published();
    if (found) {
      assertSame(found);
      break;
    }
    if (status !== 0) throw new Error(`npm publish failed with status ${status}.`);
    if (attempt === 20) throw new Error(`npm accepted ${id} and does not serve it yet.`);
    await wait(15_000);
  }
  console.log(`${id} is on npm, with the content that was tested.`);
}
