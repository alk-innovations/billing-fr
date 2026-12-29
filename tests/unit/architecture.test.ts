import { globSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { describe, expect, it } from 'vitest';

/** What each part may import, besides itself. The VAT engine must stay usable without Stripe. */
const ALLOWED: Readonly<Record<string, readonly string[]>> = {
  core: [],
  tax: ['core'],
  reporting: ['core', 'tax', 'invoicing'],
};

const importsOf = (file: string) =>
  [...readFileSync(file, 'utf8').matchAll(/^(?:import|export)[^;]*? from '([^']+)'/gm)].map(
    ([, specifier = '']) => specifier,
  );

describe.each(Object.entries(ALLOWED))('src/%s', (part, allowed) => {
  const files = globSync(`src/${part}/**/*.ts`);

  it('imports only the parts it may depend on', () => {
    expect(files.length).toBeGreaterThan(0);
    const forbidden = files.flatMap((file) =>
      importsOf(file).flatMap((specifier) => {
        if (!specifier.startsWith('.')) return specifier.startsWith('node:') ? [] : [specifier];
        const target = normalize(join(dirname(file), specifier)).split('/')[1] ?? '';
        return target === part || allowed.includes(target) ? [] : [`${file}: ${specifier}`];
      }),
    );

    expect(forbidden).toEqual([]);
  });
});
