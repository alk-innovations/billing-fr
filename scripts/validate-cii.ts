/**
 * Sends the sample invoices of the tests to the public validator of SUPER PDP. It needs no account,
 * and applies the CII schema, the EN 16931 rules and the French rules of the FNFE-MPE. The files
 * hold synthetic data only. The validator only answers from the European Union.
 *
 * Usage: node scripts/validate-cii.ts [file.xml ...]
 */
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

interface Report {
  readonly data: readonly {
    readonly file_name: string;
    readonly is_valid: boolean;
    readonly subreports: readonly {
      readonly validator: string;
      readonly checks_count: number;
      readonly failures: readonly unknown[];
    }[];
  }[];
}

const fixtures = resolve(import.meta.dirname, '../tests/fixtures/cii');
const files =
  process.argv.length > 2
    ? process.argv.slice(2)
    : readdirSync(fixtures).map((name) => join(fixtures, name));

const results = await Promise.all(
  files.map(async (file) => {
    const form = new FormData();
    form.set(
      'file_name',
      new Blob([readFileSync(file)], { type: 'application/xml' }),
      basename(file),
    );
    const response = await fetch('https://api.superpdp.tech/v1.beta/validation_reports', {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`The validator answered ${response.status}`);
    return ((await response.json()) as Report).data;
  }),
);

for (const { file_name, is_valid, subreports } of results.flat()) {
  const checks = subreports.reduce((sum, { checks_count }) => sum + checks_count, 0);
  console.log(`${is_valid ? 'valid  ' : 'INVALID'} ${file_name} (${checks} checks)`);
  if (is_valid) continue;
  process.exitCode = 1;
  console.error(JSON.stringify(subreports, null, 2));
}
