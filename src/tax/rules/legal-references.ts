import type { CalendarDate } from '../../core/dates.ts';

/** A text a decision relies on. */
export interface LegalReference {
  /** Stable identifier. */
  readonly id: string;
  /** Short citation, as it would appear in a document. */
  readonly title: string;
  readonly url: string;
  /** Day a maintainer last read the source. */
  readonly checkedOn: CalendarDate;
  /** First day this text applies, when it replaced another one. */
  readonly effectiveFrom?: CalendarDate;
  /** Last day this text applies, when its end is known. */
  readonly effectiveTo?: CalendarDate;
}

const CHECKED_ON = '2026-12-29';

/**
 * VAT leaves the tax code (CGI) for the code of taxes on goods and services (CIBS) on 1 January
 * 2027, without a change of substance. Each rule cites both, and a decision only returns the ones
 * that applied on its date. https://bofip.impots.gouv.fr/bofip/14901-PGP.html
 */
const cgi = (article: string, legiarti: string) =>
  ({
    title: `CGI, art. ${article}`,
    url: `https://www.legifrance.gouv.fr/codes/article_lc/${legiarti}`,
    checkedOn: CHECKED_ON,
    effectiveTo: '2026-12-31',
  }) as const;
const cibs = (article: string, legiarti: string) =>
  ({
    title: `CIBS, art. ${article}`,
    url: `https://www.legifrance.gouv.fr/codes/article_lc/${legiarti}`,
    checkedOn: CHECKED_ON,
    effectiveFrom: '2027-01-01',
  }) as const;
const bofip = (id: string, paragraphs: string, page: string) =>
  ({
    title: `${id}, § ${paragraphs}`,
    url: `https://bofip.impots.gouv.fr/bofip/${page}`,
    checkedOn: CHECKED_ON,
  }) as const;
const directive = (articles: string) =>
  ({
    title: `Directive 2006/112/EC, ${articles}`,
    url: 'https://eur-lex.europa.eu/eli/dir/2006/112/oj',
    checkedOn: CHECKED_ON,
  }) as const;
const regulation = (articles: string) =>
  ({
    title: `Implementing Regulation (EU) No 282/2011, ${articles}`,
    url: 'https://eur-lex.europa.eu/eli/reg_impl/2011/282/oj',
    checkedOn: CHECKED_ON,
  }) as const;

const REFERENCES = {
  // Place of supply
  'cgi-259': cgi('259', 'LEGIARTI000021642728'),
  'cgi-259-0': cgi('259-0', 'LEGIARTI000021642730'),
  'cgi-259-b': cgi('259 B', 'LEGIARTI000023412175'),
  'cgi-259-d': cgi('259 D', 'LEGIARTI000048835152'),
  'cibs-l211-7': cibs('L. 211-7', 'LEGIARTI000054526924'),
  'cibs-l211-92': cibs('L. 211-92', 'LEGIARTI000054526698'),
  'cibs-l211-146': cibs('L. 211-146', 'LEGIARTI000054526540'),
  'cibs-l232-18': cibs('L. 232-18', 'LEGIARTI000054524616'),
  'cibs-l112-4-2': cibs('L. 112-4-2', 'LEGIARTI000054562052'),
  'directive-7': directive('art. 7'),
  'directive-44': directive('art. 44'),
  'directive-58-59c': directive('art. 58 and 59c'),
  'bofip-champ-20-10': bofip(
    'BOI-TVA-CHAMP-20-10',
    '10',
    '1340-PGP.html/identifiant=BOI-TVA-CHAMP-20-10-20230118',
  ),
  'bofip-champ-20-50-20': bofip(
    'BOI-TVA-CHAMP-20-50-20',
    '10',
    '1488-PGP.html/identifiant=BOI-TVA-CHAMP-20-50-20-20211229',
  ),
  'bofip-champ-20-50-40-20': bofip(
    'BOI-TVA-CHAMP-20-50-40-20',
    '210 to 280',
    '11964-PGP.html/identifiant=BOI-TVA-CHAMP-20-50-40-20-20211222',
  ),
  'bofip-geo-20-40-business': bofip(
    'BOI-TVA-GEO-20-40',
    '130 and 230',
    '792-PGP.html/identifiant=BOI-TVA-GEO-20-40-20240724',
  ),
  'bofip-geo-20-40-consumer': bofip(
    'BOI-TVA-GEO-20-40',
    '110, 210 and 220',
    '792-PGP.html/identifiant=BOI-TVA-GEO-20-40-20240724',
  ),
  // Rates and scope
  'cgi-278': cgi('278', 'LEGIARTI000026950057'),
  'cgi-294': cgi('294, 1', 'LEGIARTI000027978194'),
  'cgi-296': cgi('296', 'LEGIARTI000028419532'),
  'cibs-l213-151': cibs('L. 213-151', 'LEGIARTI000054526012'),
  tedb: {
    title: 'European Commission, Taxes in Europe Database',
    url: 'https://ec.europa.eu/taxation_customs/tedb/',
    checkedOn: CHECKED_ON,
  },
  // Who owes the tax
  'cgi-283': cgi('283', 'LEGIARTI000051214570'),
  'cibs-l215-2': cibs('L. 215-2 and L. 215-4', 'LEGIARTI000054525603'),
  'directive-196': directive('art. 196'),
  'bofip-decla-10-10-20': bofip(
    'BOI-TVA-DECLA-10-10-20',
    '150',
    '3218-PGP.html/identifiant=BOI-TVA-DECLA-10-10-20-20260909',
  ),
  // Status and location of the customer
  'regulation-18': regulation('art. 18'),
  'regulation-24b-24f': regulation('art. 24b and 24f'),
  'bofip-champ-20-50-10': bofip(
    'BOI-TVA-CHAMP-20-50-10',
    '20, 40 and 70',
    '1487-PGP.html/identifiant=BOI-TVA-CHAMP-20-50-10-20120912',
  ),
  // Invoices and returns
  'cgi-ann2-242-nonies-a': {
    title: 'CGI, annex II, art. 242 nonies A',
    url: 'https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000050811276',
    checkedOn: CHECKED_ON,
  },
  'bofip-decla-30-20-20-10': bofip(
    'BOI-TVA-DECLA-30-20-20-10',
    '200',
    '140-PGP.html/identifiant=BOI-TVA-DECLA-30-20-20-10-20131018',
  ),
  'bofip-decla-20-20-40': bofip(
    'BOI-TVA-DECLA-20-20-40',
    '140 to 230',
    '979-PGP.html/identifiant=BOI-TVA-DECLA-20-20-40-20220216',
  ),
  'bofip-decla-20-20-60-10': bofip(
    'BOI-TVA-DECLA-20-20-60-10',
    '10 to 110',
    '13240-PGP.html/identifiant=BOI-TVA-DECLA-20-20-60-10-20220629',
  ),
  'impots-services-between-businesses': {
    title: 'impots.gouv.fr, Prestations entre assujettis',
    url: 'https://www.impots.gouv.fr/professionnel/prestations-entre-assujettis',
    checkedOn: CHECKED_ON,
  },
} as const;

/** Identifier of a {@link LegalReference}. */
export type LegalReferenceId = keyof typeof REFERENCES;

/** Every text the tax rules rely on, by identifier. */
export const LEGAL_REFERENCES: Readonly<Record<LegalReferenceId, LegalReference>> =
  Object.fromEntries(
    Object.entries(REFERENCES).map(([id, reference]) => [id, { id, ...reference }]),
  ) as Readonly<Record<LegalReferenceId, LegalReference>>;

/** The references among `ids` that applied on a date. */
export function legalReferencesOn(
  ids: readonly LegalReferenceId[],
  date: CalendarDate,
): LegalReference[] {
  return ids
    .map((id) => LEGAL_REFERENCES[id])
    .filter(
      ({ effectiveFrom, effectiveTo }) =>
        (!effectiveFrom || effectiveFrom <= date) && (!effectiveTo || date <= effectiveTo),
    );
}
