import type { StripeFranceErrorCode } from '../../src/core/errors.ts';

export type Locale = 'en' | 'fr';

/** What each error means and what to do. The compiler checks that no code is missing. */
export const ERRORS: Record<StripeFranceErrorCode, Record<Locale, string>> = {
  INVALID_ARGUMENT: {
    en: 'A value passed to the library makes no sense here. Fix the call.',
    fr: 'Une valeur passée à la bibliothèque n’a pas de sens ici. Corrigez l’appel.',
  },
  INVALID_AMOUNT: {
    en: 'An amount is not a whole number of cents, or cannot be calculated.',
    fr: 'Un montant n’est pas un nombre entier de centimes, ou n’est pas calculable.',
  },
  INVALID_DATE: {
    en: 'Not a calendar date. Pass `YYYY-MM-DD` or a `Date`.',
    fr: 'Ce n’est pas une date. Passez `AAAA-MM-JJ` ou un objet `Date`.',
  },
  UNSUPPORTED_CURRENCY: {
    en: 'The currency is unknown, or the amount must be in euros.',
    fr: 'La devise est inconnue, ou le montant doit être en euros.',
  },
  INVALID_CONFIGURATION: {
    en: 'An option is missing or wrong. `details.option` names it when it can.',
    fr: 'Une option manque ou est incorrecte. `details.option` la nomme quand c’est possible.',
  },
  TAX_DECISION_NOT_APPLICABLE: {
    en: 'This decision cannot become a tax rate or change a subscription. Test its `status` first.',
    fr: 'Cette décision ne peut pas devenir un taux ni modifier un abonnement. Testez d’abord son `status`.',
  },
  INCOMPATIBLE_TAX_CONFIGURATION: {
    en: 'Stripe Tax and manual tax rates are used together. Keep one.',
    fr: 'Stripe Tax et des taux manuels sont utilisés ensemble. Gardez un seul des deux.',
  },
  STRIPE_OBJECT_NOT_EXPANDED: {
    en: 'A Stripe object was read without a field the library needs. Add it to `expand`.',
    fr: 'Un objet Stripe a été lu sans un champ nécessaire. Ajoutez-le à `expand`.',
  },
  STRIPE_OBJECT_UNSUPPORTED: {
    en: 'This kind of Stripe object is not covered.',
    fr: 'Ce type d’objet Stripe n’est pas pris en charge.',
  },
  TAX_PLAN_STALE: {
    en: 'The subscription changed after the plan was made. Make a new plan.',
    fr: 'L’abonnement a changé depuis la préparation du plan. Refaites un plan.',
  },
  INVOICE_INVALID: {
    en: 'The invoice cannot be written. Look at the issues given by `validateInvoice`.',
    fr: 'La facture ne peut pas être écrite. Regardez les problèmes donnés par `validateInvoice`.',
  },
  WEBHOOK_SIGNATURE_INVALID: {
    en: 'The webhook is forged, too old, or its body was changed. Answer 400.',
    fr: 'Le webhook est falsifié, trop ancien, ou son corps a été modifié. Répondez 400.',
  },
  WEBHOOK_MODE_MISMATCH: {
    en: 'A test event reached the live endpoint, or the opposite. `receive` ignores it for you.',
    fr: 'Un événement de test est arrivé en production, ou l’inverse. `receive` l’ignore pour vous.',
  },
  WEBHOOK_ACCOUNT_MISMATCH: {
    en: 'The event comes from an account you do not accept. `receive` ignores it for you.',
    fr: 'L’événement vient d’un compte que vous n’acceptez pas. `receive` l’ignore pour vous.',
  },
  PROVIDER_AUTHENTICATION_FAILED: {
    en: 'The platform refused the credentials.',
    fr: 'La plateforme a refusé les identifiants.',
  },
  PROVIDER_ACCESS_DENIED: {
    en: 'The credentials are right, and do not allow this operation.',
    fr: 'Les identifiants sont bons, mais n’autorisent pas cette opération.',
  },
  PROVIDER_ENVIRONMENT_MISMATCH: {
    en: 'Test data was about to reach production, or the opposite. Nothing was sent.',
    fr: 'Des données de test allaient partir en production, ou l’inverse. Rien n’a été envoyé.',
  },
  PROVIDER_REQUEST_REJECTED: {
    en: 'The platform refused the content. Sending it again will not help.',
    fr: 'La plateforme a refusé le contenu. Le renvoyer ne servira à rien.',
  },
  PROVIDER_RATE_LIMITED: {
    en: 'Too many requests. Try again later.',
    fr: 'Trop de requêtes. Réessayez plus tard.',
  },
  PROVIDER_UNAVAILABLE: {
    en: 'The platform is failing. Nothing was sent. Try again later.',
    fr: 'La plateforme est en panne. Rien n’a été envoyé. Réessayez plus tard.',
  },
  PROVIDER_NETWORK_ERROR: {
    en: 'The platform could not be reached. Nothing was sent. Try again later.',
    fr: 'La plateforme est injoignable. Rien n’a été envoyé. Réessayez plus tard.',
  },
  PROVIDER_RESPONSE_INVALID: {
    en: 'The answer of the platform is not the documented one. Report it.',
    fr: 'La réponse de la plateforme n’est pas celle documentée. Signalez-le.',
  },
  PROVIDER_CAPABILITY_UNSUPPORTED: {
    en: 'The platform cannot do this.',
    fr: 'La plateforme ne sait pas le faire.',
  },
  SUBMISSION_OUTCOME_UNKNOWN: {
    en: 'The connection broke in the middle: the invoice may have arrived. Call the same method again later. It asks the platform first.',
    fr: 'La connexion a été coupée en cours de route : la facture est peut-être arrivée. Rappelez la même méthode plus tard. Elle interroge d’abord la plateforme.',
  },
};

export const TEXT = {
  en: {
    code: 'Code',
    meaning: 'Meaning',
    severity: 'Severity',
    remediation: 'What to do',
    rule: 'Rule',
    period: 'Period',
    result: 'Result',
    sources: 'Sources',
    reference: 'Text',
    checked: 'Read on',
    applies: 'Applies',
    country: 'Country',
    rate: 'Rate',
    since: 'since',
    from: 'from',
    until: 'until',
    noVat: 'no VAT',
    customerCountry: 'rate of the customer’s country',
    always: 'no known end',
    versions: (tax: string, reporting: string) =>
      `VAT rules: \`${tax}\`. E-reporting rules: \`${reporting}\`.`,
  },
  fr: {
    code: 'Code',
    meaning: 'Signification',
    severity: 'Gravité',
    remediation: 'Que faire',
    rule: 'Règle',
    period: 'Période',
    result: 'Résultat',
    sources: 'Sources',
    reference: 'Texte',
    checked: 'Lu le',
    applies: 'S’applique',
    country: 'Pays',
    rate: 'Taux',
    since: 'depuis le',
    from: 'à partir du',
    until: 'jusqu’au',
    noVat: 'pas de TVA',
    customerCountry: 'taux du pays du client',
    always: 'pas de fin connue',
    versions: (tax: string, reporting: string) =>
      `Règles de TVA : \`${tax}\`. Règles d’e-reporting : \`${reporting}\`.`,
  },
} as const;
