/** Checks every internal link of the built site, down to the heading it points to. */
import { existsSync, globSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const output = fileURLToPath(new URL('../.vitepress/dist', import.meta.url));
const base = '/stripe-france/';
const site = 'https://alk-innovations.github.io';

const pages = globSync('**/*.html', { cwd: output });
const html = new Map(pages.map((page) => [page, readFileSync(join(output, page), 'utf8')]));
const idsOf = new Map(
  [...html].map(([page, text]) => [
    page,
    new Set([...text.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => id)),
  ]),
);

function fileOf(path: string): string | undefined {
  const name = path.slice(base.length);
  return [name, `${name}.html`, posix.join(name, 'index.html')].find(
    (candidate) =>
      candidate !== '' && !candidate.endsWith('/') && existsSync(join(output, candidate)),
  );
}

const broken: string[] = [];
let count = 0;
for (const [page, text] of html) {
  for (const [, link = ''] of text.matchAll(/<a\s[^>]*?href="([^"]+)"/g)) {
    const url = new URL(link.replaceAll('&amp;', '&'), `${site}${base}${page}`);
    if (url.origin !== site || !url.pathname.startsWith(base)) continue;
    count += 1;
    const file = fileOf(decodeURIComponent(url.pathname));
    const id = decodeURIComponent(url.hash.slice(1));
    if (file === undefined) broken.push(`${page}: ${link} does not exist`);
    else if (id !== '' && idsOf.has(file) && !idsOf.get(file)?.has(id)) {
      broken.push(`${page}: ${link} has no such heading`);
    }
  }
}
if (count === 0) broken.push('No internal link was found: is the site built?');
if (broken.length > 0) {
  console.error([...new Set(broken)].join('\n'));
  process.exit(1);
}
console.log(`${count} internal links in ${pages.length} pages, all valid.`);
