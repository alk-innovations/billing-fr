/**
 * Publishes, next to each page of the built site, the same page in Markdown, then `llms.txt` and
 * `llms-full.txt`. Everything comes from the pages themselves, so that agents and people read the
 * same thing.
 */
import { globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, posix, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PAGES, SECTION_TITLES } from '../.vitepress/navigation.ts';

const docs = fileURLToPath(new URL('..', import.meta.url));
const output = join(docs, '.vitepress/dist');
const site = 'https://alk-innovations.github.io/billing-fr/';
const manifest = JSON.parse(readFileSync(join(docs, '../package.json'), 'utf8')) as {
  version: string;
};

/** Markdown that needs nothing from VitePress: no include, no component, no front matter. */
function plain(file: string): string {
  const folder = dirname(file);
  return readFileSync(file, 'utf8')
    .replace(/^---\n[\s\S]*?\n---\n+/, '')
    .replace(/<!--@include: (\S+?)-->/g, (_, path: string) =>
      readFileSync(join(folder, path), 'utf8').trim(),
    )
    .replace(/^<<< (\S+)(?: \[(.+)\])?$/gm, (_, path: string, label?: string) => {
      const code = readFileSync(join(folder, path), 'utf8').trim();
      const title = label ? `${label}:\n\n` : '';
      return `${title}\`\`\`${extname(path).slice(1)}\n${code}\n\`\`\``;
    })
    .replace(/^```ts run$/gm, '```ts')
    .replace(/^:::.*\n/gm, '')
    .replace(/^<\/?(div|[A-Z]\w+).*>\n/gm, '')
    .replace(/ \{#[\w-]+\}$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const metadata = (file: string, name: string) =>
  new RegExp(`^${name}: (.+)$`, 'm').exec(readFileSync(file, 'utf8'))?.[1] ?? '';

const sources = globSync('**/*.md', {
  cwd: docs,
  exclude: (path) =>
    /(^|\/)(node_modules|\.generated|\.vitepress|scripts)(\/|$)/.test(String(path)),
});
for (const source of sources) {
  const target = join(output, source);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${plain(join(docs, source))}\n`);
}

const sourceOf = (page: string) => `${page.endsWith('/') ? `${page}index` : page}.md`;
const introduction = `# Billing FR

> Open-source TypeScript toolkit for French VAT, electronic invoicing and e-reporting, alone or with Stripe
> Billing. npm package
> \`@alk-innovations/billing-fr\`, version ${manifest.version}. Independent project, not affiliated with Stripe or
> the French tax administration.

Rules for agents:

- Use only the exports listed in [AI agents](${site}ai-integration/index.md). The types in the package are the reference.
- A decision has a rate only when its \`status\` is \`determined\`. Never replace another status with 0% or 20%.
- Never test with production keys, real customers or real invoices.
`;

let section = '';
const index = PAGES.map((page) => {
  const file = join(docs, sourceOf(page));
  const title = SECTION_TITLES.get(page) ?? '';
  const heading = title === section ? '' : `\n## ${title}\n\n`;
  section = title;
  return `${heading}- [${metadata(file, 'title')}](${site}${sourceOf(page)}): ${metadata(file, 'description')}\n`;
});
const optional = `\n## Optional\n\n- [All pages in one file](${site}llms-full.txt)\n- [API reference](${site}reference/api/index.md): every export and its types\n- [French documentation](${site}fr/index.md)\n`;
writeFileSync(join(output, 'llms.txt'), `${introduction}${index.join('')}${optional}`);

const pages = PAGES.map((page) => {
  const source = sourceOf(page);
  // Relative links lose their meaning once the pages are together.
  const text = plain(join(docs, source)).replace(
    /\]\((\.{1,2}\/[^)]+)\)/g,
    (_, link: string) => `](${site}${posix.join(posix.dirname(source), link)})`,
  );
  return `<!-- ${site}${source} -->\n\n${text}`;
});
writeFileSync(join(output, 'llms-full.txt'), `${introduction}\n${pages.join('\n\n')}\n`);

console.log(
  `${sources.length} Markdown pages, llms.txt and llms-full.txt in ${relative(docs, output)}.`,
);
