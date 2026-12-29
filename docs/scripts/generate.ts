/**
 * Writes the parts of the documentation that come from the code, in `.generated/`. Pages include
 * them, so that they cannot say anything else than what the library does.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { STRIPE_FRANCE_ERROR_CODES } from '../../src/core/errors.ts';
import { ISSUES } from '../../src/invoicing/issues.ts';
import {
  REPORTING_REFERENCES,
  REPORTING_RULES,
  REPORTING_RULES_VERSION,
} from '../../src/reporting/index.ts';
import {
  EU_STANDARD_RATES,
  LEGAL_REFERENCES,
  type LegalReference,
  TAX_RULES,
  TAX_RULES_VERSION,
} from '../../src/tax/index.ts';
import { DECISIONS, ERRORS, type Locale, ROUTES, TEXT } from './content.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const output = `${root}docs/.generated`;
const manifest = JSON.parse(readFileSync(`${root}package.json`, 'utf8')) as {
  name: string;
  version: string;
  engines: { node: string };
  peerDependencies: { stripe: string };
  exports: Record<string, unknown>;
};

const cell = (text: string) => text.replaceAll('|', '\\|').replaceAll('\n', ' ');
const table = (head: readonly string[], rows: readonly (readonly string[])[]) =>
  [
    `| ${head.join(' | ')} |`,
    `|${head.map(() => '---').join('|')}|`,
    ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`),
  ].join('\n');

const anchor = (id: string) => `source-${id}`;

function write(locale: Locale) {
  const text = TEXT[locale];
  const percent = (rate: number) =>
    new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(
      rate / 100,
    );
  const save = (name: string, content: string) => {
    mkdirSync(`${output}/${locale}`, { recursive: true });
    writeFileSync(`${output}/${locale}/${name}.md`, `${content}\n`);
  };
  const period = (from?: string, to?: string | null) =>
    [from && `${text.from} ${from}`, to ? `${text.until} ${to}` : from && text.always]
      .filter(Boolean)
      .join(', ');
  const cite = (ids: readonly string[], all: Readonly<Record<string, LegalReference>>) =>
    ids.map((id) => `[${all[id]?.title ?? id}](#${anchor(id)})`).join('<br>');

  save('versions', text.versions(TAX_RULES_VERSION, REPORTING_RULES_VERSION));
  save(
    'error-codes',
    table(
      [text.code, text.meaning],
      STRIPE_FRANCE_ERROR_CODES.map((code) => [`\`${code}\``, ERRORS[code][locale]]),
    ),
  );
  save(
    'decision-codes',
    table(
      [text.status, text.code, text.meaning],
      Object.entries(DECISIONS).flatMap(([status, codes]) =>
        Object.entries(codes).map(([code, meaning]) => [
          `\`${status}\``,
          `\`${code}\``,
          meaning[locale],
        ]),
      ),
    ),
  );
  save(
    'route-codes',
    table(
      [text.code, text.meaning],
      Object.entries(ROUTES).map(([code, meaning]) => [`\`${code}\``, meaning[locale]]),
    ),
  );
  save(
    'invoice-issues',
    table(
      [text.code, text.severity, text.meaning, text.remediation],
      Object.entries(ISSUES).map(([code, [severity, message, remediation]]) => [
        `\`${code}\``,
        severity,
        message,
        remediation,
      ]),
    ),
  );
  save(
    'tax-rules',
    table(
      [text.rule, text.result, text.period, text.sources],
      TAX_RULES.map((rule) => {
        const { rate, reasonCode } = rule.outcome;
        const result =
          rate === null
            ? text.noVat
            : rate === 'customer_country'
              ? text.customerCountry
              : percent(rate);
        return [
          `\`${rule.id}\`<br>${rule.description}`,
          `${result}<br>\`${reasonCode}\``,
          period(rule.effectiveFrom, rule.effectiveTo),
          cite(rule.legalReferences, LEGAL_REFERENCES),
        ];
      }),
    ),
  );
  save(
    'reporting-rules',
    table(
      [text.rule, text.result, text.sources],
      REPORTING_RULES.map((rule) => [
        `\`${rule.id}\`<br>${rule.message}`,
        `\`${rule.outcome.channel}\`<br>${rule.basis}`,
        cite(rule.legalReferences, REPORTING_REFERENCES),
      ]),
    ),
  );
  const references = { ...LEGAL_REFERENCES, ...REPORTING_REFERENCES };
  save(
    'references',
    table(
      [text.reference, text.applies, text.checked],
      Object.entries(references).map(([id, reference]: [string, LegalReference]) => [
        `<span id="${anchor(id)}"></span>[${reference.title}](${reference.url})`,
        period(reference.effectiveFrom, reference.effectiveTo),
        reference.checkedOn,
      ]),
    ),
  );
  const names = new Intl.DisplayNames([locale], { type: 'region' });
  save(
    'eu-rates',
    table(
      [text.country, text.rate],
      Object.entries(EU_STANDARD_RATES).map(([country, rates]) => [
        `${names.of(country)} (\`${country}\`)`,
        rates.map(([since, rate]) => `${percent(rate)} ${text.since} ${since}`).join('<br>'),
      ]),
    ),
  );
  save(
    'package-facts',
    table(
      [locale === 'fr' ? 'Élément' : 'Fact', locale === 'fr' ? 'Valeur' : 'Value'],
      [
        ['npm', `\`${manifest.name}\``],
        ['Version', `\`${manifest.version}\``],
        ['Node.js', `\`${manifest.engines.node}\``],
        ['Peer dependency', `\`stripe ${manifest.peerDependencies.stripe}\``],
        ['Exports', exportedNames()],
      ],
    ),
  );
}

/** Values exported by each entry point. Types are in the API reference. */
function exportedNames(): string {
  return entryPoints
    .map(({ specifier, module }) => {
      const names = Object.keys(module).sort();
      return `\`${specifier}\`: ${names.map((name) => `\`${name}\``).join(', ')}`;
    })
    .join('<br>');
}

const sourceOf = (path: string) =>
  path === '.'
    ? 'index.ts'
    : path === './superpdp'
      ? 'providers/superpdp/index.ts'
      : `${path.slice(2)}/index.ts`;
const entryPoints = await Promise.all(
  Object.keys(manifest.exports)
    .filter((path) => path !== './package.json')
    .map(async (path) => ({
      specifier: `${manifest.name}${path.slice(1)}`,
      module: (await import(`${root}src/${sourceOf(path)}`)) as object,
    })),
);

write('en');
write('fr');
