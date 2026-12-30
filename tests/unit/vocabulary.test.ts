import { globSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

// Written in two parts, so that this file does not contain what it looks for.
// "Mainland" leaves Corsica out. The word is fine for other countries.
const FORBIDDEN = new RegExp(
  `m[eé]tro${'pol'}|main${'land'}[ _]france|france hexa${'gonale'}`,
  'i',
);

it('says "European France" and "France européenne", because our words include everyone', () => {
  const files = globSync(
    [
      '*.md',
      '*.json',
      '{src,tests,examples,scripts,skills,decisions,.github}/**/*.{ts,md,json,yml}',
      'docs/**/*.{md,ts,vue}',
    ],
    {
      // Generated or installed files, and the published history.
      exclude: [
        '**/node_modules/**',
        '**/{dist,cache}/**',
        'docs/**/reference/api/**',
        'CHANGELOG.md',
      ],
    },
  );
  expect(files.length).toBeGreaterThan(100);

  const lines = files.flatMap((file) =>
    readFileSync(file, 'utf8')
      .split('\n')
      .flatMap((line, index) => (FORBIDDEN.test(line) ? [`${file}:${index + 1}`] : [])),
  );
  expect(lines).toEqual([]);
});
