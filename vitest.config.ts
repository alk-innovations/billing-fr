import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['tests/{unit,integration,contracts}/**/*.test.ts', 'examples/**/*.test.ts'],
          typecheck: {
            enabled: true,
            include: ['tests/types/**/*.test-d.ts'],
            tsconfig: './tsconfig.json',
          },
        },
      },
      {
        // Needs DATABASE_URL pointing at a disposable PostgreSQL database.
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
