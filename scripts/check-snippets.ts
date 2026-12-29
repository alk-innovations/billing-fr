/**
 * Checks every TypeScript example of the documentation against the library.
 *
 * - Each block must compile, so that no example can use an export or an option that does not exist.
 * - A page and its French translation must have the same examples and headings.
 * - A block marked `ts run` is executed, and its comments must be exactly what it prints. This needs
 *   `pnpm build` first.
 */
import { execFile, spawnSync } from 'node:child_process';
import { existsSync, globSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root = fileURLToPath(new URL('..', import.meta.url));
const directory = `${root}.snippets`;

interface Snippet {
  readonly origin: string;
  readonly code: string;
  readonly isExecutable: boolean;
  readonly name: string;
}

const snippets: Snippet[] = [];
function add(origin: string, code: string, isExecutable: boolean) {
  const name = `${origin.replace(/[^\w]+/g, '-')}`;
  snippets.push({ origin, code, isExecutable, name });
}

const lineAt = (text: string, index: number) => text.slice(0, index).split('\n').length;

const pages = globSync(['README*.md', 'docs/**/*.md', 'skills/**/*.md'], {
  cwd: root,
  exclude: (path) =>
    /node_modules|\.generated|\.vitepress|reference\/api|^docs\/fr/.test(String(path)),
});
for (const page of pages) {
  const text = readFileSync(`${root}${page}`, 'utf8');
  for (const match of text.matchAll(/^( *)```ts( run)?[^\n]*\n([\s\S]*?)^ *```/gm)) {
    const [, indent = '', run, body = ''] = match;
    const code = body.replaceAll(new RegExp(`^${indent}`, 'gm'), '');
    add(`${page}:${lineAt(text, match.index)}`, code, run !== undefined);
  }
}

// Examples in the comments of the code do not repeat the imports.
const modules: Readonly<Record<string, string>> = {
  '': 'index.ts',
  '/tax': 'tax/index.ts',
  '/stripe': 'stripe/index.ts',
  '/invoicing': 'invoicing/index.ts',
  '/reporting': 'reporting/index.ts',
  '/webhooks': 'webhooks/index.ts',
  '/postgres': 'postgres/index.ts',
  '/superpdp': 'providers/superpdp/index.ts',
};
const exported = await Promise.all(
  Object.entries(modules).map(async ([path, file]) => ({
    specifier: `@alk-innovations/stripe-france${path}`,
    names: Object.keys((await import(`${root}src/${file}`)) as object),
  })),
);
for (const file of globSync(['src/*.ts', 'src/!(core)/**/*.ts'], { cwd: root })) {
  const text = readFileSync(`${root}${file}`, 'utf8');
  for (const match of text.matchAll(/^ *\* ```ts\n([\s\S]*?)^ *\* ```/gm)) {
    const code = (match[1] ?? '').replaceAll(/^ *\* ?/gm, '');
    const imports = exported.flatMap(({ specifier, names }) => {
      const used = names.filter(
        (name) =>
          new RegExp(`\\b${name}\\b`).test(code) &&
          !new RegExp(`(import|const|function)[^;]*\\b${name}\\b[^;(]*(=|from)`).test(code),
      );
      return used.length > 0 ? `import { ${used.join(', ')} } from '${specifier}';` : [];
    });
    add(
      `${file}:${lineAt(text, match.index)}`,
      `${imports.join('\n')}\n${code}\nexport {};\n`,
      false,
    );
  }
}

const failures: string[] = [];

// A translation has the same examples and the same headings as its source.
const outlineOf = (file: string) => {
  const text = readFileSync(`${root}${file}`, 'utf8');
  const blocks = [...text.matchAll(/^ *```(?!mermaid)\w[\s\S]*?^ *```/gm)].map(([block]) => block);
  const prose = text.replaceAll(/^ *```[\s\S]*?^ *```/gm, '');
  const includes = [...prose.matchAll(/^<<< .*\/examples\/(.*)$/gm)].map(([, path]) => path);
  return { blocks, includes, headings: [...prose.matchAll(/^#+(?= )/gm)].map(([level]) => level) };
};
for (const page of pages) {
  if (page.startsWith('skills/') || page === 'README.fr.md') continue;
  const translation = page === 'README.md' ? 'README.fr.md' : page.replace(/^docs\//, 'docs/fr/');
  if (!existsSync(`${root}${translation}`)) {
    failures.push(`${page} has no translation in ${translation}`);
    continue;
  }
  const [source, translated] = [outlineOf(page), outlineOf(translation)];
  for (const part of ['blocks', 'includes', 'headings'] as const) {
    if (JSON.stringify(source[part]) !== JSON.stringify(translated[part])) {
      failures.push(`${translation} does not have the same ${part} as ${page}`);
    }
  }
}

rmSync(directory, { recursive: true, force: true });
mkdirSync(directory);
for (const { name, code } of snippets) {
  const isModule = /^(import|export) /m.test(code);
  writeFileSync(`${directory}/${name}.ts`, isModule ? code : `${code}\nexport {};\n`);
}
writeFileSync(
  `${directory}/tsconfig.json`,
  JSON.stringify({
    extends: '../tsconfig.json',
    compilerOptions: {
      noPropertyAccessFromIndexSignature: false,
      strictPropertyInitialization: false,
    },
    include: ['*.ts', '../scripts/snippets/prelude.d.ts'],
    exclude: [],
  }),
);

const compiler = spawnSync('pnpm', ['exec', 'tsc', '--noEmit', '-p', directory], {
  cwd: root,
  encoding: 'utf8',
});
if (compiler.status !== 0) {
  const byName = new Map(snippets.map((snippet) => [snippet.name, snippet.origin]));
  failures.push(
    compiler.stdout.replaceAll(
      /^\.snippets\/(.+?)\.ts\((\d+),\d+\)/gm,
      (_, name: string, line: string) => `${byName.get(name)} (line ${line} of the example)`,
    ),
  );
}

const run = promisify(execFile);
const words = (text: string) => text.split(/\s+/).filter(Boolean).join(' ');
const executables = snippets.filter(({ isExecutable }) => isExecutable);
async function execute() {
  for (let next = executables.pop(); next; next = executables.pop()) {
    const expected = next.code
      .split('\n')
      .flatMap((line) => /^\s*\/\/ ?(.*)$/.exec(line)?.[1] ?? [])
      .join('\n');
    try {
      const { stdout } = await run(process.execPath, [`${directory}/${next.name}.ts`], {
        cwd: root,
      });
      if (words(stdout) !== words(expected)) {
        failures.push(`${next.origin} prints:\n${stdout}\ninstead of:\n${expected}`);
      }
    } catch (error) {
      failures.push(`${next.origin} fails:\n${String(error)}`);
    }
  }
}
const executed = executables.length;
await Promise.all(Array.from({ length: Math.min(4, availableParallelism()) }, execute));

if (failures.length > 0) {
  console.error(failures.join('\n\n'));
  process.exit(1);
}
rmSync(directory, { recursive: true, force: true });
console.log(`${snippets.length} examples compile, and ${executed} print what they say.`);
