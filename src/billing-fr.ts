import { BillingFRError } from './core/errors.ts';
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
import {
  StripeAdapter,
  type StripeAdapterClient,
  type StripeAdapterOptions,
} from './stripe/adapter.ts';
import type { CustomerTaxFacts } from './stripe/customer.ts';
import type { DraftInvoiceTax } from './stripe/draft-invoice-tax.ts';
import type { SubscriptionTax } from './stripe/subscription-tax.ts';
import type { StripeTaxRates } from './stripe/tax-rates.ts';
import type { StripeSubscriptionLike } from './stripe/types.ts';
import type { StripeVatReturnClient } from './stripe/vat-records.ts';
import {
  loadStripeVatReturn,
  type StripeVatReturn,
  type StripeVatReturnOptions,
} from './stripe/vat-return.ts';
import type {
  DeterminedTaxDecision,
  SellerTaxProfile,
  TaxCustomer,
  TaxDecision,
} from './tax/decision.ts';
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

/** The part of the Stripe client used by {@link BillingFR}. Pass your `Stripe` instance. */
export type BillingFRStripeClient<
  Subscription extends StripeSubscriptionLike = StripeSubscriptionLike,
> = StripeAdapterClient<Subscription> &
  StripeCreditNoteClient &
  StripePaymentsClient &
  StripeVatReturnClient &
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

/** Options of {@link BillingFR}. */
export interface BillingFROptions<
  Subscription extends StripeSubscriptionLike = StripeSubscriptionLike,
> extends StripeAdapterOptions<Subscription> {
  readonly stripe: BillingFRStripeClient<Subscription>;
  readonly seller: SellerTaxProfile;
  readonly tax: TaxSystem;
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
  /** Skips the lookup in the French directory. Then pass `buyer.electronicAddress` too. */
  readonly directory?: 'reachable' | 'no_platform' | 'absent';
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
  new BillingFRError(
    'INVALID_CONFIGURATION',
    `BillingFR was created without the "${section}" option.`,
    { remediation: `Pass "${section}" to the constructor.`, details: { option: section } },
  );

/** Prepares and submits invoices. See {@link BillingFR.invoices}. */
export class BillingFRInvoices {
  readonly #stripe: StripeCreditNoteClient & StripePaymentsClient;
  readonly #account: LoadStripeDocumentOptions;
  readonly #options: NonNullable<BillingFROptions['invoicing']>;
  readonly #submitter: InvoiceSubmitter;

  /** @internal */
  constructor(
    stripe: StripeCreditNoteClient & StripePaymentsClient,
    account: LoadStripeDocumentOptions,
    options: NonNullable<BillingFROptions['invoicing']>,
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
   * if (decision.status === 'determined') {
   *   const prepared = await billing.invoices.prepare('in_123', { decision });
   *   if (prepared.status === 'ready') await billing.invoices.submit(prepared);
   * }
   * ```
   */
  async prepare(stripeId: string, options: PrepareInvoiceOptions): Promise<PreparedInvoice> {
    const { decision, directory: knownDirectory, buyer, ...mappingOptions } = options;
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
        directory,
      });

    let route = routeWith(knownDirectory);
    if (route.status === 'missing_information' && route.missing.includes('directory')) {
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
    if (route.payments === 'daily_totals') {
      await this.#reporting().reportPayments([toReportedPayment(invoice, payment)]);
      return { status: 'reported' };
    }
    if (!providerReference) {
      throw new BillingFRError(
        'INVALID_ARGUMENT',
        'The payment of an electronic invoice needs the reference of that invoice.',
        { remediation: 'Submit the invoice first, and pass the reference it returns.' },
      );
    }
    const report = (input: PaymentInput) =>
      this.#submitter.reportPayment(invoice, providerReference, toReportedPayment(invoice, input));
    const result = await report(payment);
    // It can have been reported before with its cents rounded alone: by version 0.2, or when another
    // payment of the same second was not listed yet. Then it is known, and nothing is sent.
    return result.status === 'conflict' && payment.previousAmount
      ? report({ ...payment, previousAmount: 0 })
      : result;
  }

  #reporting(): Pick<ReportingProvider, 'reportTransactions' | 'reportPayments'> {
    const { provider } = this.#options;
    if (provider.reportTransactions && provider.reportPayments) {
      return provider as ElectronicInvoicingProvider & ReportingProvider;
    }
    throw new BillingFRError(
      'PROVIDER_CAPABILITY_UNSUPPORTED',
      'This platform cannot report sales that have no electronic invoice.',
      { details: { provider: provider.name } },
    );
  }
}

/** Receives and processes webhooks. See {@link BillingFR.webhooks}. */
export class BillingFRWebhooks {
  readonly #stripe: WebhookVerifier;
  readonly #options: NonNullable<BillingFROptions['webhooks']>;

  /** @internal */
  constructor(stripe: WebhookVerifier, options: NonNullable<BillingFROptions['webhooks']>) {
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
 * const billing = new BillingFR({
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
export class BillingFR<Subscription extends StripeSubscriptionLike = StripeSubscriptionLike> {
  /** Decides the VAT of a sale. Writes nothing. */
  readonly tax: TaxDecider;
  readonly #options: BillingFROptions<Subscription>;
  readonly #managedBy: TaxSystem['managedBy'];
  readonly #adapter: StripeAdapter<Subscription>;
  readonly #invoices: BillingFRInvoices | undefined;
  readonly #webhooks: BillingFRWebhooks | undefined;

  constructor(options: BillingFROptions<Subscription>) {
    const { stripe, stripeAccount, tax, invoicing, webhooks } = options;
    const account = stripeAccount ? { stripeAccount } : {};
    this.#options = options;
    this.#managedBy = tax.managedBy;
    this.tax =
      tax.managedBy === 'external'
        ? tax.decider
        : new TaxResolver({
            seller: options.seller,
            ...(tax.vatNumberValidator && { vatNumberValidator: tax.vatNumberValidator }),
          });
    this.#adapter = new StripeAdapter<Subscription>(options);
    this.#invoices = invoicing && new BillingFRInvoices(stripe, account, invoicing);
    this.#webhooks = webhooks && new BillingFRWebhooks(stripe, webhooks);
  }

  /** Reads a Stripe customer the way `tax.resolve` expects it. See {@link StripeAdapter.customer}. */
  customer(customerId: string, facts?: CustomerTaxFacts): Promise<TaxCustomer> {
    return this.#adapter.customer(customerId, facts);
  }

  /** Finds and creates tax rates. Throws when Stripe Tax is in charge. */
  get taxRates(): StripeTaxRates {
    this.#assertCanWriteTax();
    return this.#adapter.taxRates;
  }

  /** Reviews and changes the VAT of subscriptions. Throws when Stripe Tax is in charge. */
  get subscriptions(): SubscriptionTax<Subscription> {
    this.#assertCanWriteTax();
    return this.#adapter.subscriptions;
  }

  /** Reviews and changes the VAT of draft invoices. Throws when Stripe Tax is in charge. */
  get draftInvoices(): DraftInvoiceTax {
    this.#assertCanWriteTax();
    return this.#adapter.draftInvoices;
  }

  /**
   * Totals the VAT to declare for a period, for the French return and the One Stop Shop, from what
   * Stripe recorded. Only reads. See {@link loadStripeVatReturn}.
   *
   * @param options - `vatDueOn` can be left out when the `invoicing` option already says it.
   *
   * @example
   * ```ts
   * const vat = await billing.vatReturn({
   *   start: '2027-01-01',
   *   end: '2027-01-31',
   *   vatDueOn: 'receipt',
   * });
   * console.log(vat.issues); // Look at these first: they are not in the totals.
   * console.table(vat.frenchReturn);
   * ```
   */
  async vatReturn(
    options: Pick<StripeVatReturnOptions, 'start' | 'end' | 'lookbackDays'> &
      Partial<Pick<StripeVatReturnOptions, 'vatDueOn'>>,
  ): Promise<StripeVatReturn> {
    const { stripe, stripeAccount, seller, invoicing } = this.#options;
    const vatDueOn = options.vatDueOn ?? invoicing?.seller.vatDueOn;
    if (!vatDueOn) {
      throw new BillingFRError('INVALID_CONFIGURATION', 'Nothing says when your VAT is due.', {
        remediation: "Pass vatDueOn: 'receipt', or 'debit' if you opted to pay VAT on invoicing.",
      });
    }
    return loadStripeVatReturn(stripe, {
      ...options,
      vatDueOn,
      ...(seller.euConsumerSales && { euConsumerSales: seller.euConsumerSales }),
      ...(stripeAccount && { stripeAccount }),
    });
  }

  /** Electronic invoices and e-reporting. Needs the `invoicing` option. */
  get invoices(): BillingFRInvoices {
    if (!this.#invoices) throw notConfigured('invoicing');
    return this.#invoices;
  }

  /** Stripe webhooks. Needs the `webhooks` option. */
  get webhooks(): BillingFRWebhooks {
    if (!this.#webhooks) throw notConfigured('webhooks');
    return this.#webhooks;
  }

  #assertCanWriteTax(): void {
    if (this.#managedBy !== 'stripe_tax') return;
    throw new BillingFRError(
      'INCOMPATIBLE_TAX_CONFIGURATION',
      'Stripe Tax is in charge of the VAT: the library does not write tax rates.',
      { remediation: "Pass tax: { managedBy: 'library' } to move away from Stripe Tax." },
    );
  }
}
