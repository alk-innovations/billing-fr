/**
 * Tests the npm package the way users get it: packs it, checks its content, exports and types, then
 * installs the tarball in temporary projects with npm and pnpm.
 *
 * Usage: node scripts/test-package.ts [path/to/existing.tgz]
 */
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { checkPackage, createPackageFromTarballData } from '@arethetypeswrong/core';
import { publint } from 'publint';
import { formatMessage } from 'publint/utils';
import manifest from '../package.json' with { type: 'json' };

const root = resolve(import.meta.dirname, '..');
const workspace = mkdtempSync(join(tmpdir(), 'billing-fr-package-'));
async function run(command: string, args: string[], cwd: string): Promise<string> {
  try {
    return (await promisify(execFile)(command, args, { cwd, encoding: 'utf8' })).stdout;
  } catch (error) {
    const { stdout = '', stderr = '' } = error as { stdout?: string; stderr?: string };
    throw new Error(`${command} ${args.join(' ')} failed in ${cwd}\n${stdout}${stderr}`);
  }
}

async function pack(): Promise<string> {
  await run('pnpm', ['pack', '--pack-destination', workspace], root);
  const file = readdirSync(workspace).find((name) => name.endsWith('.tgz'));
  if (!file) throw new Error('pnpm pack produced no tarball');
  return join(workspace, file);
}

/** Only these files may be published. Anything else is a mistake. */
const ALLOWED = [
  /^package\.json$/,
  /^LICENSE$/,
  /^README(\.fr)?\.md$/,
  /^CHANGELOG\.md$/,
  /^dist\/[\w.-]+\.(mjs|cjs|d\.mts|d\.cts)$/,
  /^skills\/billing-fr\/[\w/.-]+\.(md|ts|sql)$/,
];

async function checkContent(tarball: string): Promise<void> {
  const files = (await run('tar', ['-tzf', tarball], root))
    .split('\n')
    .filter((line) => line && !line.endsWith('/'))
    .map((line) => line.replace(/^package\//, ''));
  const unexpected = files.filter((file) => !ALLOWED.some((pattern) => pattern.test(file)));
  if (unexpected.length > 0) throw new Error(`Unexpected files: ${unexpected.join(', ')}`);
  for (const required of ['package.json', 'LICENSE', 'README.md']) {
    if (!files.includes(required)) throw new Error(`Missing file: ${required}`);
  }
  console.log(`content: ${files.length} files, all expected`);
}

async function checkExports(tarball: string): Promise<void> {
  const data = new Uint8Array(readFileSync(tarball));
  const { messages, pkg } = await publint({ pack: { tarball: data.buffer }, strict: true });
  for (const message of messages) console.error(formatMessage(message, pkg));
  if (messages.length > 0) throw new Error('publint found problems');

  const analysis = await checkPackage(createPackageFromTarballData(data));
  if (!analysis.types) throw new Error('The package has no types');
  // Node 10 resolution ignores `exports`. Node 22 is the oldest version supported.
  const problems = analysis.problems.filter(
    (problem) => !('resolutionKind' in problem && problem.resolutionKind === 'node10'),
  );
  if (problems.length > 0) throw new Error(`Type problems: ${JSON.stringify(problems, null, 2)}`);
  console.log('exports: publint and Are the Types Wrong found nothing');
}

const entries = Object.keys(manifest.exports)
  .filter((path) => path !== './package.json')
  .map((path) => ({
    name: path === '.' ? 'index' : path.slice(2),
    specifier: path === '.' ? manifest.name : `${manifest.name}/${path.slice(2)}`,
  }));
// The trailing underscore keeps `stripe` free for the Stripe client.
const identifier = (name: string) => `${name.replaceAll('-', '_')}_`;

async function checkConsumer(
  tarball: string,
  packageManager: 'npm' | 'pnpm',
  stripe: string,
): Promise<void> {
  const cwd = join(workspace, `${packageManager}-stripe-${stripe}`);
  mkdirSync(cwd);
  const write = (name: string, content: unknown) =>
    writeFileSync(
      join(cwd, name),
      typeof content === 'string' ? content : JSON.stringify(content, null, 2),
    );
  write('package.json', {
    name: 'consumer',
    private: true,
    dependencies: { [manifest.name]: `file:${tarball}`, stripe },
    devDependencies: {
      '@types/node': '^22',
      typescript: manifest.devDependencies.typescript,
      typescript7: 'npm:typescript@^7.1.0',
    },
  });
  if (packageManager === 'npm') await run('npm', ['install', '--no-audit', '--no-fund'], cwd);
  else await run('pnpm', ['install', '--ignore-workspace', '--no-frozen-lockfile'], cwd);

  write(
    'esm.mjs',
    entries
      .map(
        ({ name, specifier }) =>
          `import * as ${identifier(name)} from '${specifier}';\nif (Object.keys(${identifier(name)}).length === 0) throw new Error('${specifier} is empty');`,
      )
      .join('\n'),
  );
  write(
    'cjs.cjs',
    entries
      .map(
        ({ specifier }) =>
          `if (Object.keys(require('${specifier}')).length === 0) throw new Error('${specifier} is empty');`,
      )
      .join('\n'),
  );
  await Promise.all([run('node', ['esm.mjs'], cwd), run('node', ['cjs.cjs'], cwd)]);

  const typed = entries
    .map(
      ({ name, specifier }) =>
        `import * as ${identifier(name)} from '${specifier}';\nexport type T_${identifier(name)} = typeof ${identifier(name)};`,
    )
    .join('\n');
  // A real Stripe client must be accepted, whatever its version and the module system.
  const withStripe = `${typed}
import Stripe from 'stripe';
declare const stripe: Stripe;
export const eventId: string = webhooks_.verifyStripeWebhook({ stripe, payload: '', signature: '', secret: '' }).id;
const decision = tax_.resolveVat({
  seller: { country: 'FR', vatStatus: 'taxable' },
  customer: { type: 'company', address: { country: 'GP' } },
  serviceType: 'saas',
  transactionDate: '2026-12-29',
});
const taxRates = new stripe_.StripeTaxRates({ stripe });
export const subscriptions = new stripe_.SubscriptionTax({ stripe, taxRates });
export const adapter = new stripe_.StripeAdapter({ stripe });
export const customerCountry = async () => {
  const customer = await stripe.customers.retrieve('cus_1', { expand: ['tax_ids'] });
  return customer.deleted ? null : stripe_.toTaxCustomer(customer).address.country;
};
export const invoice = async () => {
  const document = await invoicing_.loadStripeInvoice(stripe, 'in_1');
  await invoicing_.loadStripeCreditNote(stripe, 'cn_1');
  const provider = new superpdp_.SuperPdpProvider({
    clientId: 'id',
    clientSecret: 'secret',
    environment: 'sandbox',
  });
  return new invoicing_.InvoiceSubmitter({
    provider,
    store: new invoicing_.InMemorySubmissionStore(),
  }) && document.invoice.number;
};
export const billing = async () => {
  const facade = new index_.BillingFR({
    stripe,
    seller: { country: 'FR', vatStatus: 'taxable' },
    tax: { managedBy: 'library' },
  });
  const [payment] = await facade.invoices.payments('in_1');
  if (decision.status !== 'determined') return null;
  const route = reporting_.routeSale({
    decision,
    seller: { companySize: 'small', vatDueOn: 'receipt' },
    directory: 'reachable',
  });
  return [facade.subscriptions, payment?.amount, route.status];
};
export const rate: number | null = decision.status === 'determined' ? decision.rate : null;
`;
  write('types.mts', withStripe);
  write('types.cts', withStripe);
  await Promise.all(
    ['typescript', 'typescript7'].flatMap((compiler) => {
      const { bin } = JSON.parse(
        readFileSync(join(cwd, 'node_modules', compiler, 'package.json'), 'utf8'),
      ) as { bin: { tsc: string } };
      // skipLibCheck stays off, its default: our declaration files must be valid by themselves.
      const tsc = [join('node_modules', compiler, bin.tsc), '--noEmit', '--strict'];
      const base = [...tsc, '--esModuleInterop', '--types', 'node'];
      const bundler = ['--module', 'esnext', '--moduleResolution', 'bundler'];
      return [
        run('node', [...base, '--module', 'nodenext', 'types.mts', 'types.cts'], cwd),
        run('node', [...base, ...bundler, 'types.mts'], cwd),
      ];
    }),
  );
  console.log(`consumer: ${packageManager}, stripe ${stripe}: ESM, CommonJS and types work`);
}

/** The VAT engine must install, run and compile in a project that knows nothing about Stripe. */
async function checkTaxOnly(tarball: string): Promise<void> {
  const cwd = join(workspace, 'tax-only');
  mkdirSync(cwd);
  writeFileSync(
    join(cwd, 'package.json'),
    JSON.stringify({
      name: 'consumer',
      private: true,
      dependencies: { [manifest.name]: `file:${tarball}` },
      devDependencies: { typescript: manifest.devDependencies.typescript },
    }),
  );
  await run('npm', ['install', '--no-audit', '--no-fund', '--strict-peer-deps'], cwd);
  const installed = readdirSync(join(cwd, 'node_modules')).filter((name) => !name.startsWith('.'));
  if (installed.sort().join() !== '@alk-innovations,typescript') {
    throw new Error(`The VAT engine installs more than itself: ${installed.join(', ')}`);
  }
  const code = `import { resolveVat } from '${manifest.name}/tax';
const decision = resolveVat({
  seller: { country: 'FR', vatStatus: 'taxable' },
  customer: { type: 'company', address: { country: 'FR', postalCode: '97110' } },
  serviceType: 'saas',
  transactionDate: '2026-12-29',
});
if (decision.status !== 'determined' || decision.rate !== 8.5) throw new Error(decision.status);
`;
  writeFileSync(join(cwd, 'tax.mts'), code);
  // Node.js 22 needs the flag, later versions accept it.
  await run('node', ['--experimental-strip-types', '--no-warnings', 'tax.mts'], cwd);
  const tsc = join('node_modules', 'typescript', 'bin', 'tsc');
  await run('node', [tsc, '--noEmit', '--strict', '--module', 'nodenext', 'tax.mts'], cwd);
  console.log('consumer: npm, without Stripe: the VAT engine works alone');
}

try {
  const existing = process.argv[2];
  const tarball = existing ? resolve(existing) : await pack();
  const results = await Promise.allSettled([
    checkContent(tarball),
    checkExports(tarball),
    // The oldest and the newest major versions the peer dependency range allows.
    checkConsumer(tarball, 'npm', '^23.0.0'),
    checkConsumer(tarball, 'pnpm', '^18.0.0'),
    checkTaxOnly(tarball),
  ]);
  for (const result of results) {
    if (result.status === 'fulfilled') continue;
    process.exitCode = 1;
    console.error(result.reason);
  }
} finally {
  rmSync(workspace, { recursive: true, force: true });
}
