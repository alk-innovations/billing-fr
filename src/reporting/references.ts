import type { LegalReference } from '../tax/rules/legal-references.ts';

const CHECKED_ON = '2026-12-29';

/**
 * Unlike the rest of the VAT rules, e-invoicing and e-reporting stay in the CGI after 1 January
 * 2027, until decrees move them to the CIBS (BOI-RES-TVA-000253).
 */
const cgi = (article: string, legiarti: string) =>
  ({
    title: `CGI, art. ${article}`,
    url: `https://www.legifrance.gouv.fr/codes/article_lc/${legiarti}`,
    checkedOn: CHECKED_ON,
  }) as const;
const bofip = (id: string, paragraphs: string, page: number) =>
  ({
    title: `${id}, § ${paragraphs}`,
    url: `https://bofip.impots.gouv.fr/bofip/${page}-PGP.html/identifiant=${id}-20260930`,
    checkedOn: CHECKED_ON,
  }) as const;

const REFERENCES = {
  'cgi-289-bis': cgi('289 bis', 'LEGIARTI000053546660'),
  'cgi-290': cgi('290', 'LEGIARTI000053546668'),
  'cgi-290-a': cgi('290 A', 'LEGIARTI000053546674'),
  'cgi-ann4-41-septies-m': cgi('41 septies M of annex IV', 'LEGIARTI000054606222'),
  'cgi-ann4-41-septies-p': cgi('41 septies P of annex IV', 'LEGIARTI000054606241'),
  'bofip-foreign-business': bofip('BOI-TVA-DECLA-20-30-50-10', '50', 13898),
  'bofip-eu-consumer': bofip('BOI-TVA-DECLA-20-30-50-10', '90', 13898),
  'bofip-not-in-directory': bofip('BOI-TVA-DECLA-20-30-50-10', '100', 13898),
  'bofip-overseas': bofip('BOI-TVA-DECLA-20-30-50-10', '170 to 190', 13898),
  'bofip-monaco': bofip('BOI-TVA-DECLA-20-30-50-10', '200 and 210', 13898),
  'bofip-daily-totals': bofip('BOI-TVA-DECLA-20-30-50-20', '50 and 60', 13899),
  'bofip-frequency': bofip('BOI-TVA-DECLA-20-30-50-30', '50 to 100', 13900),
  'bofip-calendar': bofip('BOI-TVA-DECLA-20-30-60', '1', 13901),
  'bofip-payments': bofip('BOI-TVA-DECLA-20-30-60', '20 to 150', 13901),
  'bofip-payment-frequency': bofip('BOI-TVA-DECLA-20-30-60', '170 to 210', 13901),
  'dgfip-specifications': {
    title: 'DGFiP, external specifications of electronic invoicing 3.3',
    url: 'https://www.impots.gouv.fr/specifications-externes-b2b',
    checkedOn: CHECKED_ON,
  },
} as const;

/** Identifier of a text the reporting rules rely on. */
export type ReportingReferenceId = keyof typeof REFERENCES;

/** Every text the reporting rules rely on, by identifier. */
export const REPORTING_REFERENCES: Readonly<Record<ReportingReferenceId, LegalReference>> =
  Object.fromEntries(
    Object.entries(REFERENCES).map(([id, reference]) => [id, { id, ...reference }]),
  ) as Readonly<Record<ReportingReferenceId, LegalReference>>;
