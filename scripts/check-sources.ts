/**
 * Opens every official source the rules cite. It reads no content and changes nothing: a person
 * reads the new text and decides.
 *
 * Exits with 1 when a source is gone, and with 2 when none could be opened.
 */
import { REPORTING_REFERENCES } from '../src/reporting/index.ts';
import { LEGAL_REFERENCES } from '../src/tax/index.ts';

const urls = new Set(
  [...Object.values(LEGAL_REFERENCES), ...Object.values(REPORTING_REFERENCES)].map(
    ({ url }) => url.split('#')[0] ?? url,
  ),
);

const gone: string[] = [];
const unreadable: string[] = [];
let answers = 0;
for (const url of urls) {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(20_000),
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; link-checker)' },
    });
    await response.body?.cancel();
    answers += 1;
    if (response.status === 404 || response.status === 410) gone.push(`${response.status} ${url}`);
    else if (!response.ok) unreadable.push(`${response.status} ${url}`);
  } catch (error) {
    // `fetch` hides the reason of a network error in its cause.
    const { name, cause } = error as Error & { cause?: { code?: string } };
    const reason = cause?.code ?? name;
    // The site itself no longer exists.
    (reason === 'ENOTFOUND' ? gone : unreadable).push(`${reason} ${url}`);
  }
}

if (answers === 0) {
  console.error('No source answers: this machine has no working network.');
  process.exit(2);
}
// Légifrance refuses robots: that says nothing about the page.
if (unreadable.length > 0) console.warn(`Not checked:\n${unreadable.join('\n')}\n`);
if (gone.length > 0) {
  console.error(`Gone:\n${gone.join('\n')}`);
  process.exit(1);
}
console.log(`${urls.size - unreadable.length} of ${urls.size} sources answer.`);
