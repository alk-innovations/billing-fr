import { calendarDateFromUnixSeconds, toCalendarDate } from '../core/dates.ts';
import { BillingFRError } from '../core/errors.ts';
import type { Issue } from '../core/issues.ts';
import {
  collect,
  isProrationCredit,
  loadTaxRates,
  type StripeLineParentLike,
  type StripeTaxAmountLike,
} from '../invoicing/stripe-documents.ts';
import type { TaxDecision } from '../tax/decision.ts';
import type { TaxManagement } from './configuration.ts';
import {
  isTaxRateFor,
  type StripeTaxRates,
  TAX_RATE_METADATA_KEY,
  type TaxBehavior,
  type TaxRateLookup,
} from './tax-rates.ts';
import type { StripeRequestOptionsLike, StripeTaxRateLike } from './types.ts';

/** The part of an invoice that sets its VAT, while it is a draft. */
export interface StripeDraftInvoiceLike {
  readonly status: string | null;
  readonly automatic_tax: { readonly enabled: boolean };
  /** When Stripe will issue it. */
  readonly automatically_finalizes_at?: number | null;
  readonly customer_tax_exempt?: string | null;
  readonly default_tax_rates: readonly StripeTaxRateLike[];
}

/** The part of an invoice line that sets its VAT. */
export interface StripeDraftInvoiceLineLike {
  readonly id: string;
  readonly amount: number;
  readonly taxes: readonly StripeTaxAmountLike[] | null;
  /** Says whether the line is a proration. */
  readonly parent?: StripeLineParentLike | null;
}

/** The part of the Stripe client used by {@link DraftInvoiceTax}. */
export interface DraftInvoiceTaxClient {
  readonly invoices: {
    retrieve(
      id: string,
      params?: object,
      options?: StripeRequestOptionsLike,
    ): Promise<StripeDraftInvoiceLike>;
    listLineItems(
      id: string,
      params?: { limit: number },
      options?: StripeRequestOptionsLike,
    ): AsyncIterable<StripeDraftInvoiceLineLike>;
    update(
      id: string,
      params: { default_tax_rates: string[]; automatic_tax?: { enabled: false } },
      options?: StripeRequestOptionsLike,
    ): Promise<unknown>;
    updateLines(
      id: string,
      params: { lines: { id: string; tax_rates: string[] }[] },
      options?: StripeRequestOptionsLike,
    ): Promise<unknown>;
  };
  readonly taxRates: {
    retrieve(
      id: string,
      params?: object,
      options?: StripeRequestOptionsLike,
    ): Promise<StripeTaxRateLike>;
  };
}

/** Why a plan cannot be applied as it is. */
export type DraftInvoiceTaxIssueCode =
  | 'TAX_NOT_DETERMINED'
  | 'INVOICE_NOT_DRAFT'
  | 'STRIPE_TAX_ENABLED'
  | 'CUSTOMER_TAX_EXEMPT'
  | 'LINE_TAX_RATES_WOULD_BE_REPLACED'
  | 'CREDIT_AT_ANOTHER_RATE'
  | 'PRICE_TAX_BEHAVIOR_UNKNOWN'
  | 'PRICE_TAX_BEHAVIOR_MIXED'
  | 'PRICE_TAX_BEHAVIOR_CONFLICT';

/** Choices the library never makes for you. */
export interface PlanDraftInvoiceTaxOptions {
  /**
   * Whether the prices contain the VAT. Leave it out: it is read from the lines. Needed only when no
   * tax was calculated yet, because Stripe then does not say it on the invoice.
   */
  readonly taxBehavior?: TaxBehavior;
  /** Turn Stripe Tax off on the invoice. Defaults to `false`: the plan is then blocked. */
  readonly replaceStripeTax?: boolean;
  /**
   * Remove tax rates set on single lines, which win over the rate of the invoice. Defaults to
   * `false`: the plan is then blocked, since a line may have its own rate for a good reason.
   */
  readonly replaceLineTaxRates?: boolean;
}

/** What would change on a draft invoice. Nothing is written until `apply`. */
export interface DraftInvoiceTaxPlan {
  /**
   * - `up_to_date`: the invoice charges the right VAT, even if it was issued since.
   * - `change`: call `apply` to change it.
   * - `blocked`: see `issues`.
   */
  readonly status: 'up_to_date' | 'change' | 'blocked';
  readonly invoiceId: string;
  readonly decision: TaxDecision;
  readonly taxBehavior: TaxBehavior | null;
  readonly current: {
    readonly managedBy: TaxManagement;
    /** Rates in use, as percentages. Empty when Stripe Tax decides. */
    readonly percentages: readonly number[];
  };
  /** Tax rate to use, or `null` when the plan is blocked before that. */
  readonly taxRate: TaxRateLookup | null;
  /**
   * Lines that do not charge the right VAT yet. The credit of a proration is not one of them: it gives
   * back a part of an earlier sale, and Stripe keeps the VAT of that sale.
   */
  readonly linesToChange: readonly string[];
  readonly issues: readonly Issue<DraftInvoiceTaxIssueCode>[];
  /** State the plan was made from. `apply` refuses to run if it changed. */
  readonly basedOn: string;
}

/** Options of {@link DraftInvoiceTax}. */
export interface DraftInvoiceTaxOptions {
  readonly stripe: DraftInvoiceTaxClient;
  readonly taxRates: StripeTaxRates;
  /** Connected account to work on. Defaults to the account of the API key. */
  readonly stripeAccount?: string;
}

const MESSAGES: Readonly<Record<DraftInvoiceTaxIssueCode, readonly [string, string, string]>> = {
  TAX_NOT_DETERMINED: [
    'decision',
    'The tax decision is not determined.',
    'Set auto_advance: false on the invoice so that Stripe does not issue it, and complete the information the decision asks for.',
  ],
  INVOICE_NOT_DRAFT: [
    'status',
    'The invoice was issued. Its VAT cannot change anymore.',
    'If its VAT is wrong, issue a credit note and a new invoice.',
  ],
  STRIPE_TAX_ENABLED: [
    'automatic_tax.enabled',
    'Stripe Tax calculates the tax of this invoice.',
    'Pass replaceStripeTax: true to turn it off and use a tax rate.',
  ],
  CUSTOMER_TAX_EXEMPT: [
    'customer_tax_exempt',
    'Stripe charges no tax to this customer, whatever the tax rate, but VAT is due.',
    "Check why the customer has tax_exempt 'exempt' or 'reverse', then set it to 'none'.",
  ],
  LINE_TAX_RATES_WOULD_BE_REPLACED: [
    'lines',
    'Some lines have their own tax rates, different from the decision.',
    'Check why, then pass replaceLineTaxRates: true to use one rate for the whole invoice.',
  ],
  CREDIT_AT_ANOTHER_RATE: [
    'lines',
    'The invoice gives back a part of an earlier sale, whose VAT was different and cannot be kept.',
    'Set the tax rate of each line yourself. The credit must keep the VAT that was charged.',
  ],
  PRICE_TAX_BEHAVIOR_UNKNOWN: [
    'lines',
    'The lines do not say whether their price contains the VAT.',
    "Pass taxBehavior: 'inclusive' or 'exclusive'.",
  ],
  PRICE_TAX_BEHAVIOR_MIXED: [
    'lines',
    'Some prices contain the VAT and others do not: one tax rate cannot serve both.',
    'Set tax rates on each line yourself.',
  ],
  PRICE_TAX_BEHAVIOR_CONFLICT: [
    'lines',
    'taxBehavior does not agree with the lines on whether the prices contain the VAT.',
    'Leave taxBehavior out.',
  ],
};

function issue(code: DraftInvoiceTaxIssueCode): Issue<DraftInvoiceTaxIssueCode> {
  const [path, message, remediation] = MESSAGES[code];
  return { code, severity: 'error', path, message, remediation };
}

interface Draft {
  readonly invoice: StripeDraftInvoiceLike;
  /** Lines that cost something: a free one, such as a trial, has no VAT to get right. */
  readonly lines: readonly StripeDraftInvoiceLineLike[];
  /** Nothing was invoiced yet, not even for free. */
  readonly isEmpty: boolean;
}

const behaviorOf = (rate: StripeTaxRateLike): TaxBehavior =>
  rate.inclusive ? 'inclusive' : 'exclusive';

const behaviorsOf = ({ taxes }: StripeDraftInvoiceLineLike) =>
  (taxes ?? []).map(({ tax_behavior: behavior }) => behavior);

const rateIdsOf = (line: StripeDraftInvoiceLineLike) =>
  (line.taxes ?? []).flatMap(({ tax_rate_details: details }) => details?.tax_rate ?? []);

/**
 * Reviews and changes the VAT of an invoice before it is issued.
 *
 * Stripe keeps a renewal invoice as a draft for about an hour, and tells you with `invoice.created`.
 * Decide the VAT again at that moment: the invoice then follows the address, the VAT number and the
 * rules of that day, whatever the subscription says. It also serves invoices that belong to no
 * subscription, which start without any tax rate.
 *
 * Like {@link SubscriptionTax}, `plan` reads and explains, `apply` writes.
 */
export class DraftInvoiceTax {
  readonly #stripe: DraftInvoiceTaxClient;
  readonly #taxRates: StripeTaxRates;
  readonly #requestOptions: StripeRequestOptionsLike;

  constructor(options: DraftInvoiceTaxOptions) {
    this.#stripe = options.stripe;
    this.#taxRates = options.taxRates;
    this.#requestOptions = options.stripeAccount ? { stripeAccount: options.stripeAccount } : {};
  }

  /**
   * Compares a draft invoice with a tax decision, without writing anything.
   *
   * @example
   * ```ts
   * const plan = await draftInvoices.plan('in_123', decision);
   * if (plan.status === 'change') await draftInvoices.apply(plan);
   * ```
   */
  async plan(
    invoiceId: string,
    decision: TaxDecision,
    options: PlanDraftInvoiceTaxOptions = {},
  ): Promise<DraftInvoiceTaxPlan> {
    const draft = await this.#read(invoiceId);
    const { invoice } = draft;
    const lines = draft.lines.filter((line) => !isProrationCredit(line));
    const credits = draft.lines.filter(isProrationCredit);
    const rates = new Map(
      (await loadTaxRates(this.#stripe, draft.lines, this.#requestOptions)).map((rate) => [
        rate.id,
        rate,
      ]),
    );
    const managedBy = managementOf(draft);
    const { default_tax_rates: defaultRates } = invoice;
    const exempt = isTaxExempt(invoice);

    /** Whether tax rates are exactly the one the decision calls for. */
    const fits = (candidates: readonly (StripeTaxRateLike | undefined)[]) => {
      const [rate] = candidates;
      return (
        decision.status === 'determined' &&
        candidates.length === 1 &&
        rate !== undefined &&
        // Stripe Tax can show 20% and collect nothing.
        (rate.effective_percentage ?? rate.percentage) === rate.percentage &&
        isTaxRateFor(rate, decision, behaviorOf(rate))
      );
    };
    const isRight = (line: StripeDraftInvoiceLineLike) => {
      const ids = rateIdsOf(line);
      // Stripe hides the rates of a customer it exempts.
      return exempt && ids.length === 0 ? true : fits(ids.map((id) => rates.get(id)));
    };
    // Free lines, and nothing else. An empty draft is not free: its lines are still to come.
    const isFreeOfCharge = !draft.isEmpty && draft.lines.length === 0 && !options.taxBehavior;
    // A line added to a draft takes the rate of the invoice. Without one, it would have no VAT.
    const isDefaultRight =
      invoice.status !== 'draft' ||
      (defaultRates.length === 0 ? lines.length > 0 : fits(defaultRates));
    const isCurrent =
      isFreeOfCharge || (managedBy !== 'stripe_tax' && lines.every(isRight) && isDefaultRight);

    const stated = new Set(lines.flatMap(behaviorsOf));
    if (stated.size === 0) for (const rate of defaultRates) stated.add(behaviorOf(rate));
    const someAreSilent =
      !exempt && defaultRates.length === 0 && lines.some((line) => behaviorsOf(line).length === 0);
    // At 0%, the customer pays the same amount either way.
    const isWithoutVat = decision.status === 'determined' && decision.treatment !== 'taxable';
    const assumed = options.taxBehavior ?? (isWithoutVat ? 'exclusive' : null);
    const [only] = stated;
    const taxBehavior =
      stated.size === 0
        ? assumed
        : stated.size === 1 && (only === 'inclusive' || only === 'exclusive')
          ? someAreSilent && !assumed
            ? null
            : only
          : null;

    const wrongLines = isCurrent ? [] : lines.filter((line) => !isRight(line));
    const expectedIds = new Set(defaultRates.map(({ id }) => id));
    if (defaultRates.length === 0) {
      // Checkout puts the rate on the items. When it is one of ours, and the same everywhere, it was
      // the VAT of the customer, not a choice made for one product.
      const inUse = new Set(wrongLines.flatMap(rateIdsOf));
      const [id = ''] = inUse;
      if (inUse.size === 1 && rates.get(id)?.metadata?.[TAX_RATE_METADATA_KEY]) expectedIds.add(id);
    }
    const hasOwnRate = (line: StripeDraftInvoiceLineLike) =>
      managedBy === 'tax_rates' && rateIdsOf(line).some((id) => !expectedIds.has(id));

    // It gives back a part of an earlier sale. Stripe keeps the tax rate of that sale, except when it
    // had none, or when Stripe Tax chose it: the credit then takes the new rate of the invoice.
    const willFollow = (line: StripeDraftInvoiceLineLike) =>
      managedBy === 'stripe_tax' || (defaultRates.length === 0 && rateIdsOf(line).length === 0);
    const losesItsRate = !isCurrent && credits.some((line) => willFollow(line) && !isRight(line));

    const issues: Issue<DraftInvoiceTaxIssueCode>[] = [];
    if (invoice.status !== 'draft' && !isCurrent) issues.push(issue('INVOICE_NOT_DRAFT'));
    if (managedBy === 'stripe_tax' && !isCurrent && !options.replaceStripeTax) {
      issues.push(issue('STRIPE_TAX_ENABLED'));
    }
    if (isFreeOfCharge) {
      // There is no VAT to get right.
    } else if (decision.status !== 'determined') {
      issues.push(issue('TAX_NOT_DETERMINED'));
    } else if (decision.treatment === 'taxable' && exempt) {
      issues.push(issue('CUSTOMER_TAX_EXEMPT'));
    }
    if (!isCurrent) {
      if (stated.size > 1) issues.push(issue('PRICE_TAX_BEHAVIOR_MIXED'));
      else if (!taxBehavior) issues.push(issue('PRICE_TAX_BEHAVIOR_UNKNOWN'));
      else if (options.taxBehavior && options.taxBehavior !== taxBehavior) {
        issues.push(issue('PRICE_TAX_BEHAVIOR_CONFLICT'));
      }
    }
    if (decision.status === 'determined') {
      if (!options.replaceLineTaxRates && wrongLines.some(hasOwnRate)) {
        issues.push(issue('LINE_TAX_RATES_WOULD_BE_REPLACED'));
      }
      if (losesItsRate) issues.push(issue('CREDIT_AT_ANOTHER_RATE'));
    }

    return {
      status: issues.length > 0 ? 'blocked' : isCurrent ? 'up_to_date' : 'change',
      invoiceId,
      decision,
      taxBehavior,
      current: {
        managedBy,
        percentages:
          managedBy === 'tax_rates'
            ? [...new Set([...rates.values()].map((rate) => rate.percentage))]
            : [],
      },
      taxRate:
        decision.status === 'determined' && taxBehavior && !isCurrent
          ? await this.#taxRates.find(decision, taxBehavior)
          : null,
      linesToChange: wrongLines.map(({ id }) => id),
      issues,
      basedOn: fingerprint(draft),
    };
  }

  /**
   * Applies a plan: the invoice uses the new tax rate. If it fails halfway, plan again and apply the
   * new plan.
   *
   * Throws `TAX_PLAN_STALE` if the invoice was issued, or if its VAT or its lines changed since the
   * plan was made, and `TAX_DECISION_NOT_APPLICABLE` if the plan is blocked. Does nothing when the
   * plan is `up_to_date`.
   */
  async apply(plan: DraftInvoiceTaxPlan): Promise<{ readonly changed: boolean }> {
    if (plan.status === 'up_to_date') return { changed: false };
    const { decision, taxBehavior, invoiceId } = plan;
    if (plan.status === 'blocked' || decision.status !== 'determined' || taxBehavior === null) {
      throw new BillingFRError('TAX_DECISION_NOT_APPLICABLE', 'This plan is blocked.', {
        remediation: 'Solve the issues of the plan, then plan again.',
        details: { issues: plan.issues.map(({ code }) => code).join(', ') },
      });
    }
    const draft = await this.#read(invoiceId);
    const { automatically_finalizes_at: issuedAt } = draft.invoice;
    const { effectiveTo } = decision;
    // A renewal prepared just before midnight is issued the day after, maybe under another rule.
    const days = [
      toCalendarDate(new Date()),
      ...(issuedAt ? [calendarDateFromUnixSeconds(issuedAt)] : []),
    ];
    const ended = effectiveTo !== null && days.some((day) => day > effectiveTo);
    if (ended || fingerprint(draft) !== plan.basedOn) {
      throw new BillingFRError(
        'TAX_PLAN_STALE',
        'The invoice, or the tax rule, changed since the plan was made.',
        { remediation: 'Decide again, for the day the invoice will be issued, then plan again.' },
      );
    }
    const taxRate = await this.#taxRates.ensure(decision, taxBehavior);
    // The lines come first: if a request fails, a new plan still finds the rate they had in common.
    // Without tax rates, there is nothing on the lines to change.
    const lines =
      plan.current.managedBy === 'tax_rates'
        ? plan.linesToChange.map((id) => ({ id, tax_rates: [taxRate.id] }))
        : [];
    for (let start = 0; start < lines.length; start += LINES_PER_REQUEST) {
      await this.#stripe.invoices.updateLines(
        invoiceId,
        { lines: lines.slice(start, start + LINES_PER_REQUEST) },
        this.#requestOptions,
      );
    }
    await this.#stripe.invoices.update(
      invoiceId,
      {
        default_tax_rates: [taxRate.id],
        ...(plan.current.managedBy === 'stripe_tax' && { automatic_tax: { enabled: false } }),
      },
      this.#requestOptions,
    );
    return { changed: true };
  }

  async #read(id: string): Promise<Draft> {
    const [invoice, lines] = await Promise.all([
      this.#stripe.invoices.retrieve(id, {}, this.#requestOptions),
      collect(this.#stripe.invoices.listLineItems(id, { limit: 100 }, this.#requestOptions)),
    ]);
    return {
      invoice,
      lines: lines.filter(({ amount }) => amount !== 0),
      isEmpty: lines.length === 0,
    };
  }
}

/** Stripe refuses more, and only its error message says so. */
const LINES_PER_REQUEST = 50;

function managementOf({ invoice, lines }: Draft): TaxManagement {
  if (invoice.automatic_tax.enabled) return 'stripe_tax';
  const hasRates =
    invoice.default_tax_rates.length > 0 || lines.some((line) => rateIdsOf(line).length > 0);
  return hasRates ? 'tax_rates' : 'none';
}

const isTaxExempt = ({ customer_tax_exempt: exempt }: StripeDraftInvoiceLike) =>
  exempt === 'exempt' || exempt === 'reverse';

/** What a plan depends on, in a form that can be compared and stored. */
function fingerprint({ invoice, lines, isEmpty }: Draft): string {
  return JSON.stringify([
    invoice.status,
    invoice.automatic_tax.enabled,
    isTaxExempt(invoice),
    isEmpty,
    invoice.default_tax_rates.map(({ id }) => id),
    lines
      .map((line) => [line.id, isProrationCredit(line), rateIdsOf(line), behaviorsOf(line)])
      .sort(([a], [b]) => String(a).localeCompare(String(b))),
  ]);
}
