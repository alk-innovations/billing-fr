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
import { appendFileSync, readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';

const [tarball = '', option] = process.argv.slice(2);
const isDryRun = option === '--dry-run';

const manifest = JSON.parse(
  execFileSync('tar', ['-xzOf', tarball, 'package/package.json'], { encoding: 'utf8' }),
) as { name: string; version: string };
const id = `${manifest.name}@${manifest.version}`;
const integrity = `sha512-${createHash('sha512').update(readFileSync(tarball)).digest('base64')}`;

const registry = `https://registry.npmjs.org/${encodeURIComponent(manifest.name)}`;

/** Reads the registry. `null` when it is certain that there is nothing at this address. */
async function read<Answer>(url: string): Promise<Answer | null> {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`npm answered ${response.status}. Try again later.`);
  return (await response.json()) as Answer;
}

type Version = { dist: { integrity: string } };

/** Waits until npm serves the version. Errors and old answers mean that nothing is known yet. */
async function waitUntilPublished(minutes: number): Promise<string | null> {
  for (let attempt = 0; attempt < minutes * 4; attempt += 1) {
    if (attempt > 0) await wait(15_000);
    try {
      // Not the address of the first check: npm caches its answers for five minutes.
      const version = await read<Version>(`${registry}/${manifest.version}`);
      if (version) return version.dist.integrity;
    } catch (error) {
      console.warn(`Not known yet: ${error instanceof Error ? error.message : error}`);
    }
  }
  return null;
}

function assertSame(found: string): void {
  if (found === integrity) return;
  throw new Error(`${id} is on npm with other content: ${found} instead of ${integrity}.`);
}

if (manifest.version === '0.0.0') throw new Error('Release Please has not set a version yet.');

const all = await read<{ versions: Record<string, Version> }>(registry);
const existing = all?.versions[manifest.version]?.dist.integrity;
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
  const found = await waitUntilPublished(status === 0 ? 10 : 6);
  if (!found) {
    throw new Error(
      status === 0
        ? `npm accepted ${id} and does not serve it yet.`
        : `npm publish failed with status ${status}, and ${id} is not on npm.`,
    );
  }
  assertSame(found);
  console.log(`${id} is on npm, with the content that was tested.`);
  // Running an old release again must not bring its site back.
  const output = process.env['GITHUB_OUTPUT'];
  if (output) appendFileSync(output, 'published=true\n');
}
