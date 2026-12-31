import type { BillingFRErrorCode } from '../../src/core/errors.ts';
import type { ReportingReviewCode } from '../../src/reporting/index.ts';
import type {
  DeterminedReasonCode,
  ManualReviewReasonCode,
  MissingReasonCode,
  UnsupportedReasonCode,
} from '../../src/tax/index.ts';

export type Locale = 'en' | 'fr';

/** What each error means and what to do. The compiler checks that no code is missing. */
export const ERRORS: Record<BillingFRErrorCode, Record<Locale, string>> = {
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

/** What each decision code means, by status. The compiler checks that no code is missing. */
export const DECISIONS: {
  determined: Record<DeterminedReasonCode, Record<Locale, string>>;
  missing_information: Record<MissingReasonCode, Record<Locale, string>>;
  manual_review: Record<ManualReviewReasonCode, Record<Locale, string>>;
  unsupported: Record<UnsupportedReasonCode, Record<Locale, string>>;
} = {
  determined: {
    DOMESTIC_SALE: {
      en: 'Sale in European France.',
      fr: 'Vente en France européenne.',
    },
    MONACO_TREATED_AS_FRANCE: {
      en: 'Monaco follows the VAT rules of France.',
      fr: 'Monaco suit les règles de TVA de la France.',
    },
    OVERSEAS_RATE: {
      en: 'Rate of Guadeloupe, Martinique and Réunion.',
      fr: 'Taux de la Guadeloupe, de la Martinique et de La Réunion.',
    },
    VAT_NOT_APPLICABLE_IN_TERRITORY: {
      en: 'French VAT does not apply in this territory.',
      fr: 'La TVA française ne s’applique pas dans ce territoire.',
    },
    EU_REVERSE_CHARGE: {
      en: 'The business of another member state pays the VAT itself.',
      fr: 'L’entreprise d’un autre État membre paie elle-même la TVA.',
    },
    EU_CONSUMER_TAXED_IN_FRANCE: {
      en: 'Consumer of another member state, taxed in France as you chose.',
      fr: 'Particulier d’un autre État membre, taxé en France selon votre choix.',
    },
    EU_CONSUMER_TAXED_AT_DESTINATION: {
      en: 'Consumer taxed at the rate of their member state.',
      fr: 'Particulier taxé au taux de son État membre.',
    },
    OUTSIDE_EU: {
      en: 'Customer outside the Union: no French VAT.',
      fr: 'Client hors de l’Union : pas de TVA française.',
    },
  },
  missing_information: {
    ADDRESS_INCOMPLETE: {
      en: 'The country or the postal code is missing.',
      fr: 'Le pays ou le code postal manque.',
    },
    ADDRESS_INVALID: {
      en: 'The country or the postal code does not exist.',
      fr: 'Le pays ou le code postal n’existe pas.',
    },
    ADDRESS_CONTRADICTORY: {
      en: 'The country and the postal code name two different territories.',
      fr: 'Le pays et le code postal désignent deux territoires différents.',
    },
    CUSTOMER_STATUS_UNKNOWN: {
      en: 'Whether the customer is a taxable person changes the VAT here.',
      fr: 'Le statut du client, assujetti ou non, change ici la TVA.',
    },
    CUSTOMER_STATUS_CONTRADICTORY: {
      en: 'The type of the customer contradicts its VAT status or its VAT number.',
      fr: 'Le type du client contredit son statut de TVA ou son numéro de TVA.',
    },
    VAT_NUMBER_REQUIRED: {
      en: 'A business of another member state needs a VAT number.',
      fr: 'Une entreprise d’un autre État membre doit donner un numéro de TVA.',
    },
    VAT_NUMBER_INVALID: {
      en: 'The VAT number does not exist.',
      fr: 'Le numéro de TVA n’existe pas.',
    },
    VAT_NUMBER_NOT_VALIDATED: {
      en: 'Nobody checked the VAT number. Use a validator.',
      fr: 'Personne n’a vérifié le numéro de TVA. Utilisez un validateur.',
    },
    VAT_NUMBER_VALIDATION_UNAVAILABLE: {
      en: 'The number was not checked, which proves nothing. The `evidence` has the reason: wait for the end of an outage, or act.',
      fr: 'Le numéro n’a pas été vérifié, ce qui ne prouve rien. Le champ `evidence` donne la raison : attendez la fin d’une panne, ou agissez.',
    },
    EU_CONSUMER_SALES_NOT_CONFIGURED: {
      en: 'Say in `seller.euConsumerSales` where your sales to European consumers are taxed.',
      fr: 'Indiquez dans `seller.euConsumerSales` où sont taxées vos ventes aux particuliers européens.',
    },
  },
  manual_review: {
    VAT_NUMBER_FROM_ANOTHER_COUNTRY: {
      en: 'The VAT number is not from the member state of the address.',
      fr: 'Le numéro de TVA ne vient pas de l’État membre de l’adresse.',
    },
    LOCATION_EVIDENCE_CONTRADICTORY: {
      en: 'The evidence of location contradicts the address of the consumer.',
      fr: 'Les éléments de localisation contredisent l’adresse du particulier.',
    },
    REGIONAL_RATE_POSSIBLE: {
      en: 'This part of the member state may have its own rate.',
      fr: 'Cette partie de l’État membre peut avoir son propre taux.',
    },
  },
  unsupported: {
    SELLER_NOT_SUPPORTED: {
      en: 'The seller is not established in European France, or charges no VAT.',
      fr: 'Le vendeur n’est pas établi en France européenne, ou ne facture pas de TVA.',
    },
    SERVICE_NOT_SUPPORTED: {
      en: 'This kind of sale has rules of its own.',
      fr: 'Ce type de vente a ses propres règles.',
    },
    SERVICE_NOT_SUPPORTED_FOR_CUSTOMER: {
      en: 'Professional service to a consumer outside European France and Monaco.',
      fr: 'Prestation à un particulier hors de France européenne et de Monaco.',
    },
    DATE_NOT_SUPPORTED: {
      en: 'The rules of the library do not go back that far.',
      fr: 'Les règles de la bibliothèque ne remontent pas si loin.',
    },
  },
};

/** Why a sale needs a person to say how to report it. */
export const ROUTES: Record<ReportingReviewCode, Record<Locale, string>> = {
  MONACO_BUSINESS: {
    en: 'No official text says how to report a business in Monaco.',
    fr: 'Aucun texte officiel ne dit comment déclarer une entreprise de Monaco.',
  },
  EU_CONSUMER_TAXED_AT_DESTINATION: {
    en: 'Consumer taxed in another member state: the French texts do not settle the case.',
    fr: 'Particulier taxé dans un autre État membre : les textes français ne tranchent pas.',
  },
  PUBLIC_BODY: {
    en: 'Public bodies receive their invoices through Chorus Pro.',
    fr: 'Les organismes publics reçoivent leurs factures par Chorus Pro.',
  },
  TREATMENT_NOT_COVERED: {
    en: 'Exempt sale: whether to report it depends on the article that exempts it.',
    fr: 'Vente exonérée : la déclaration dépend de l’article qui l’exonère.',
  },
};

export const TEXT = {
  en: {
    code: 'Code',
    meaning: 'Meaning',
    status: 'Status',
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
    status: 'Statut',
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
