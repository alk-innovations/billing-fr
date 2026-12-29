import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const source = (path: string) => fileURLToPath(new URL(`./src/${path}`, import.meta.url));

/** Examples import the package by its name. Tests run them against the sources. */
const alias = [
  { find: /^@alk-innovations\/stripe-france$/, replacement: source('index.ts') },
  {
    find: /^@alk-innovations\/stripe-france\/superpdp$/,
    replacement: source('providers/superpdp/index.ts'),
  },
  { find: /^@alk-innovations\/stripe-france\/(\w+)$/, replacement: source('$1/index.ts') },
];

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: 'unit',
          include: ['tests/{unit,contracts,agent-tasks}/**/*.test.ts', 'examples/**/*.test.ts'],
          typecheck: {
            enabled: true,
            include: ['tests/types/**/*.test-d.ts'],
            tsconfig: './tsconfig.json',
          },
        },
      },
      {
        // Needs DATABASE_URL pointing at a disposable PostgreSQL database.
        resolve: { alias },
        test: {
          name: 'postgres',
          include: ['tests/postgres/**/*.test.ts'],
          fileParallelism: false,
        },
      },
      {
        // Needs stripe-mock, on STRIPE_MOCK_URL or http://127.0.0.1:12111.
        test: { name: 'stripe-mock', include: ['tests/stripe-mock/**/*.test.ts'] },
      },
      {
        // Needs SUPER PDP sandbox credentials. Never runs in CI by default.
        resolve: { alias },
        test: { name: 'sandbox', include: ['tests/sandbox/**/*.test.ts'], testTimeout: 60_000 },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/index.ts', 'src/postgres/**'],
      reporter: ['text', 'json-summary', 'lcov'],
      thresholds: {
        lines: 90,
        branches: 85,
        'src/tax/**': { lines: 100, branches: 95 },
        'src/core/money.ts': { lines: 100, branches: 100 },
      },
    },
  },
});
