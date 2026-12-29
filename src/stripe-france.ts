import { StripeFranceError } from './core/errors.ts';
import { mapStripeDocument } from './invoicing/from-stripe.ts';
import type {
  ElectronicAddress,
  ElectronicInvoice,
  ElectronicInvoicingProvider,
  InvoiceIssue,
  InvoiceMappingOptions,
  InvoiceSeller,
  LoadStripeDocumentOptions,
  PaymentInput,
  PaymentReportResult,
  StripeCreditNoteClient,
  StripePayment,
  StripePaymentsClient,
  SubmissionResult,
  SubmissionStore,
} from './invoicing/index.ts';
import { loadStripePayments, toReportedPayment } from './invoicing/payments.ts';
import { loadStripeCreditNote, loadStripeInvoice } from './invoicing/stripe-documents.ts';
import { InvoiceSubmitter } from './invoicing/submitter.ts';
import type { ReportingProvider } from './reporting/provider.ts';
import { toReportedTransaction } from './reporting/records.ts';
import { type DeterminedRoute, type ReportingRoute, routeSale } from './reporting/route.ts';
import type { CompanySize } from './reporting/rules.ts';
import { SubscriptionTax, type SubscriptionTaxClient } from './stripe/subscription-tax.ts';
import {
  StripeTaxRates,
  type StripeTaxRatesClient,
  type StripeTaxRatesOptions,
} from './stripe/tax-rates.ts';
import type { StripeSubscriptionLike } from './stripe/types.ts';
import type { CustomerType } from './tax/classifications/customer.ts';
import type { DeterminedTaxDecision, SellerTaxProfile, TaxDecision } from './tax/decision.ts';
import { TaxResolver, type TaxResolverInput } from './tax/resolver.ts';
import type { VatNumberValidator } from './tax/validation/vat-number-validator.ts';
import type { WebhookInbox } from './webhooks/inbox.ts';
import {
  type ProcessWebhookInboxOptions,
  type ProcessWebhookInboxResult,
  processWebhookInbox,
  type ReceivedWebhook,
  receiveStripeWebhook,
} from './webhooks/process.ts';
import type { VerifyStripeWebhookOptions, WebhookVerifier } from './webhooks/verify.ts';

/** The part of the Stripe client used by {@link StripeFrance}. Pass your `Stripe` instance. */
export type StripeFranceClient<
  Subscription extends StripeSubscriptionLike = StripeSubscriptionLike,
> = SubscriptionTaxClient<Subscription> &
  StripeTaxRatesClient &
  StripeCreditNoteClient &
  StripePaymentsClient &
  WebhookVerifier;

/** Decides the VAT of a sale. Implement it to plug in another tax engine. */
export interface TaxDecider {
  resolve(input: TaxResolverInput): Promise<TaxDecision>;
}

/**
 * Who sets the VAT on your Stripe objects. There is one, never two.
 *
 * - `library`: this library decides, and writes tax rates.
 * - `external`: your own `decider` decides, and this library writes tax rates.
 * - `stripe_tax`: Stripe Tax calculates. The library decides too, to compare and to route invoices,
 *   but refuses to write tax rates.
 */
export type TaxSystem =
  | {
      readonly managedBy: 'library' | 'stripe_tax';
      readonly vatNumberValidator?: VatNumberValidator;
    }
  | { readonly managedBy: 'external'; readonly decider: TaxDecider };

/** Options of {@link StripeFrance}. */
export interface StripeFranceOptions<
  Subscription extends StripeSubscriptionLike = StripeSubscriptionLike,
> {
  readonly stripe: StripeFranceClient<Subscription>;
  /** Connected account to work on. Defaults to the account of the API key. */
  readonly stripeAccount?: string;
  readonly seller: SellerTaxProfile;
  readonly tax: TaxSystem;
  /** Label of the tax rates on invoices. See {@link StripeTaxRatesOptions}. */
  readonly taxRateName?: StripeTaxRatesOptions['displayName'];
  /** Needed by `invoices`. */
  readonly invoicing?: {
    /** What your invoices say about you. */
    readonly seller: InvoiceSeller;
    /** Sets the date the reform applies to you. */
    readonly companySize: CompanySize;
    /** Platform that sends the invoices. It reports the other sales too, if it can. */
    readonly provider: ElectronicInvoicingProvider & Partial<ReportingProvider>;
    /** Must be durable in production, such as the PostgreSQL one. */
    readonly store: SubmissionStore;
    /** See {@link InvoiceSubmitter}. */
    readonly leaseSeconds?: number;
  };
  /** Needed by `webhooks`. */
  readonly webhooks?: Pick<
    VerifyStripeWebhookOptions,
    'secret' | 'toleranceSeconds' | 'expectedMode' | 'allowedAccounts'
  > & {
    /** Must be durable in production, such as the PostgreSQL one. */
    readonly inbox: WebhookInbox;
  };
}

/** What Stripe does not know about a sale. */
export interface PrepareInvoiceOptions
  extends Pick<
    InvoiceMappingOptions,
    'buyer' | 'paymentMeans' | 'paymentTerms' | 'precedingInvoices'
  > {
  /** Tax decision for this customer on the date of the sale. */
  readonly decision: DeterminedTaxDecision;
  readonly customer?: {
    readonly type?: CustomerType | null;
    /** Skips the lookup in the French directory. Then pass `buyer.electronicAddress` too. */
    readonly directory?: 'reachable' | 'no_platform' | 'absent';
  };
}

/** A Stripe document, and what the reform requires for it. */
export type PreparedInvoice =
  /** `submit` can take it. `issues` are warnings. */
  | {
      readonly status: 'ready';
      readonly route: DeterminedRoute;
      readonly invoice: ElectronicInvoice;
      readonly issues: readonly InvoiceIssue[];
    }
  /** Something is wrong or missing: see `issues`. */
  | {
      readonly status: 'invalid';
      readonly route: ReportingRoute;
      readonly invoice: ElectronicInvoice | null;
      readonly issues: readonly InvoiceIssue[];
    }
  /** The rules give no answer yet: see `route`. */
  | {
      readonly status: 'undetermined';
      readonly route: Exclude<ReportingRoute, DeterminedRoute>;
    };

const notConfigured = (section: string) =>
  new StripeFranceError(
    'INVALID_CONFIGURATION',
    `StripeFrance was created without the "${section}" option.`,
    { remediation: `Pass "${section}" to the constructor.`, details: { option: section } },
  );

/** Prepares and submits invoices. See {@link StripeFrance.invoices}. */
export class StripeFranceInvoices {
  readonly #stripe: StripeCreditNoteClient & StripePaymentsClient;
  readonly #account: LoadStripeDocumentOptions;
  readonly #options: NonNullable<StripeFranceOptions['invoicing']>;
  readonly #submitter: InvoiceSubmitter;

  /** @internal */
  constructor(
    stripe: StripeCreditNoteClient & StripePaymentsClient,
    account: LoadStripeDocumentOptions,
    options: NonNullable<StripeFranceOptions['invoicing']>,
  ) {
    this.#stripe = stripe;
    this.#account = account;
    this.#options = options;
    this.#submitter = new InvoiceSubmitter(options);
  }

  /**
   * Reads a finalized invoice (`in_…`) or credit note (`cn_…`) from Stripe, and says what the reform
   * requires for it. Writes nothing.
   *
   * French businesses are looked up in the directory of the platform, which also gives their
   * electronic address. When one has several and none is general, `issues` asks for
   * `buyer.electronicAddress`.
   *
   * @example
   * ```ts
   * const prepared = await billing.invoices.prepare('in_123', { decision });
   * if (prepared.status === 'ready') await billing.invoices.submit(prepared);
   * ```
   */
  async prepare(stripeId: string, options: PrepareInvoiceOptions): Promise<PreparedInvoice> {
    const { decision, customer = {}, buyer, ...mappingOptions } = options;
    const { seller, companySize, provider } = this.#options;
    const document = stripeId.startsWith('cn_')
      ? await loadStripeCreditNote(this.#stripe, stripeId, this.#account)
      : await loadStripeInvoice(this.#stripe, stripeId, this.#account);
    let address: ElectronicAddress | null = null;
    const map = (scope: InvoiceMappingOptions['scope']) =>
      mapStripeDocument(document, {
        ...mappingOptions,
        seller,
        scope,
        taxDecision: decision,
        buyer: { ...buyer, electronicAddress: buyer?.electronicAddress ?? address },
      });
    const routeWith = (directory: 'reachable' | 'no_platform' | 'absent' | undefined) =>
      routeSale({
        decision,
        seller: { companySize, vatDueOn: seller.vatDueOn },
        customer: { type: customer.type, directory },
      });

    let route = routeWith(customer.directory);
    if (route.status === 'missing_information' && route.missing.includes('customer.directory')) {
      const mapping = map('B2B');
      const siren = mapping.invoice?.buyer.siren;
      // The mapping says that the SIREN is missing.
      if (!siren) return { ...mapping, status: 'invalid', route };
      const company = await provider.lookupCompany(siren);
      route = routeWith(company.status);
      // A business that chose no platform yet still gets an electronic invoice. Its address must then
      // start with its SIREN, and there is nothing to add to it.
      address =
        company.status === 'reachable' ? company.defaultAddress : { scheme: '0225', value: siren };
    }
    if (route.status !== 'determined') return { status: 'undetermined', route };
    const mapping = map(route.scope);
    return mapping.status === 'valid'
      ? { ...mapping, status: 'ready', route }
      : { ...mapping, route };
  }

  /**
   * Does what the reform requires: sends the invoice through the platform, or reports its amounts
   * only. Sends it once, however often it is called.
   *
   * With `dryRun`, checks everything and sends nothing.
   */
  async submit(
    prepared: Extract<PreparedInvoice, { status: 'ready' }>,
    options: { readonly dryRun?: boolean } = {},
  ): Promise<SubmissionResult | { readonly status: 'reported' }> {
    const { route, invoice } = prepared;
    if (route.category === null) return this.#submitter.submit(invoice, options);
    const transaction = toReportedTransaction(invoice, route.category);
    const provider = this.#reporting();
    if (options.dryRun) return { status: 'ready' };
    await provider.reportTransactions([transaction]);
    return { status: 'reported' };
  }

  /** Allows a corrected invoice to be sent again. See {@link InvoiceSubmitter.reopen}. */
  reopen(invoice: ElectronicInvoice, providerReference: string): Promise<boolean> {
    return this.#submitter.reopen(invoice, providerReference);
  }

  /** Reads the payments and the refunds of an invoice. See {@link loadStripePayments}. */
  payments(invoiceId: string): Promise<StripePayment[]> {
    return loadStripePayments(this.#stripe, invoiceId, this.#account);
  }

  /**
   * Reports a payment or a refund, when the VAT depends on it. Reports it once, however often it is
   * called.
   *
   * @param prepared - The invoice, once submitted.
   * @param payment - One of `payments`, or money received outside Stripe.
   * @param providerReference - Returned by `submit`. Not needed when only amounts are reported.
   */
  async reportPayment(
    prepared: Extract<PreparedInvoice, { status: 'ready' }>,
    payment: PaymentInput,
    providerReference?: string,
  ): Promise<PaymentReportResult | { readonly status: 'reported' | 'not_required' }> {
    const { route, invoice } = prepared;
    if (route.payments === 'none') return { status: 'not_required' };
    const reported = toReportedPayment(invoice, payment);
    if (route.payments === 'daily_totals') {
      await this.#reporting().reportPayments([reported]);
      return { status: 'reported' };
    }
    if (!providerReference) {
      throw new StripeFranceError(
        'INVALID_ARGUMENT',
        'The payment of an electronic invoice needs the reference of that invoice.',
        { remediation: 'Submit the invoice first, and pass the reference it returns.' },
      );
    }
    return this.#submitter.reportPayment(invoice, providerReference, reported);
  }

  #reporting(): Pick<ReportingProvider, 'reportTransactions' | 'reportPayments'> {
    const { provider } = this.#options;
    if (provider.reportTransactions && provider.reportPayments) {
      return provider as ElectronicInvoicingProvider & ReportingProvider;
    }
    throw new StripeFranceError(
      'PROVIDER_CAPABILITY_UNSUPPORTED',
      'This platform cannot report sales that have no electronic invoice.',
      { details: { provider: provider.name } },
    );
  }
}

/** Receives and processes webhooks. See {@link StripeFrance.webhooks}. */
export class StripeFranceWebhooks {
  readonly #stripe: WebhookVerifier;
  readonly #options: NonNullable<StripeFranceOptions['webhooks']>;

  /** @internal */
  constructor(stripe: WebhookVerifier, options: NonNullable<StripeFranceOptions['webhooks']>) {
    this.#stripe = stripe;
    this.#options = options;
  }

  /** Verifies and stores an event. Call it from the endpoint. See {@link receiveStripeWebhook}. */
  receive(
    request: Pick<VerifyStripeWebhookOptions, 'payload' | 'signature'>,
  ): Promise<ReceivedWebhook> {
    return receiveStripeWebhook({ ...this.#options, stripe: this.#stripe, ...request });
  }

  /** Processes stored events. Call it from a worker. See {@link processWebhookInbox}. */
  process(options: Omit<ProcessWebhookInboxOptions, 'inbox'>): Promise<ProcessWebhookInboxResult> {
    return processWebhookInbox({ ...options, inbox: this.#options.inbox });
  }
}

/**
 * Everything the library does, configured once for one seller and one Stripe account.
 *
 * Each part also exists on its own, in the other entry points of the package: use those if you need
 * only one of them. Creating an instance makes no request.
 *
 * @example
 * ```ts
 * const billing = new StripeFrance({
 *   stripe,
 *   seller: { country: 'FR', vatStatus: 'taxable' },
 *   tax: { managedBy: 'library' },
 * });
 * const decision = await billing.tax.resolve({
 *   customer: { type: 'company', address: { country: 'GP' } },
 *   serviceType: 'saas',
 *   transactionDate: new Date(),
 * });
 * ```
 */
export class StripeFrance<Subscription extends StripeSubscriptionLike = StripeSubscriptionLike> {
  /** Decides the VAT of a sale. Writes nothing. */
  readonly tax: TaxDecider;
  readonly #managedBy: TaxSystem['managedBy'];
  readonly #taxRates: StripeTaxRates;
  readonly #subscriptions: SubscriptionTax<Subscription>;
  readonly #invoices: StripeFranceInvoices | undefined;
  readonly #webhooks: StripeFranceWebhooks | undefined;

  constructor(options: StripeFranceOptions<Subscription>) {
    const { stripe, stripeAccount, tax, taxRateName, invoicing, webhooks } = options;
    const account = stripeAccount ? { stripeAccount } : {};
    this.#managedBy = tax.managedBy;
    this.tax =
      tax.managedBy === 'external'
        ? tax.decider
        : new TaxResolver({
            seller: options.seller,
            ...(tax.vatNumberValidator && { vatNumberValidator: tax.vatNumberValidator }),
          });
    this.#taxRates = new StripeTaxRates({
      stripe,
      ...account,
      ...(taxRateName && { displayName: taxRateName }),
    });
    this.#subscriptions = new SubscriptionTax<Subscription>({
      stripe,
      taxRates: this.#taxRates,
      ...account,
    });
    this.#invoices = invoicing && new StripeFranceInvoices(stripe, account, invoicing);
    this.#webhooks = webhooks && new StripeFranceWebhooks(stripe, webhooks);
  }

  /** Finds and creates tax rates. Throws when Stripe Tax is in charge. */
  get taxRates(): StripeTaxRates {
    this.#assertCanWriteTax();
    return this.#taxRates;
  }

  /** Reviews and changes the VAT of subscriptions. Throws when Stripe Tax is in charge. */
  get subscriptions(): SubscriptionTax<Subscription> {
    this.#assertCanWriteTax();
    return this.#subscriptions;
  }

  /** Electronic invoices and e-reporting. Needs the `invoicing` option. */
  get invoices(): StripeFranceInvoices {
    if (!this.#invoices) throw notConfigured('invoicing');
    return this.#invoices;
  }

  /** Stripe webhooks. Needs the `webhooks` option. */
  get webhooks(): StripeFranceWebhooks {
    if (!this.#webhooks) throw notConfigured('webhooks');
    return this.#webhooks;
  }

  #assertCanWriteTax(): void {
    if (this.#managedBy !== 'stripe_tax') return;
    throw new StripeFranceError(
      'INCOMPATIBLE_TAX_CONFIGURATION',
      'Stripe Tax is in charge of the VAT: the library does not write tax rates.',
      { remediation: "Pass tax: { managedBy: 'library' } to move away from Stripe Tax." },
    );
  }
}
