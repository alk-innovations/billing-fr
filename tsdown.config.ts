import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    tax: 'src/tax/index.ts',
    stripe: 'src/stripe/index.ts',
    invoicing: 'src/invoicing/index.ts',
    reporting: 'src/reporting/index.ts',
    superpdp: 'src/providers/superpdp/index.ts',
    webhooks: 'src/webhooks/index.ts',
    postgres: 'src/postgres/index.ts',
  },
  format: ['esm', 'cjs'],
  platform: 'node',
  target: 'node22',
  dts: true,
  sourcemap: false,
  clean: true,
  fixedExtension: true,
  deps: { neverBundle: ['stripe'] },
});
