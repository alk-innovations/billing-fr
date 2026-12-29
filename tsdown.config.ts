import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: {
    tax: 'src/tax/index.ts',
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
