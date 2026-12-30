import type { SellerTaxProfile, TaxDecision, TaxInput } from './decision.ts';
import { resolveVat } from './resolve.ts';
import type { VatNumberValidation, VatNumberValidator } from './validation/vat-number-validator.ts';

/** Options of {@link TaxResolver}. */
export interface TaxResolverOptions {
  readonly seller: SellerTaxProfile;
  /**
   * Checks the VAT numbers of customers in other member states. Without it, their decision is
   * `missing_information` unless you pass `vatNumberValidation` yourself.
   */
  readonly vatNumberValidator?: VatNumberValidator;
}

/** {@link TaxInput} without the seller. */
export type TaxResolverInput = Omit<TaxInput, 'seller'>;

/** Decides on behalf of one seller, and validates VAT numbers when the decision needs it. */
export class TaxResolver {
  readonly #seller: SellerTaxProfile;
  readonly #validator: VatNumberValidator | undefined;

  constructor(options: TaxResolverOptions) {
    this.#seller = options.seller;
    this.#validator = options.vatNumberValidator;
  }

  /**
   * Same as `resolveVat`. The validator is only called when the decision depends on it: a customer
   * in France, overseas or outside the EU never causes a network request. It is called again when
   * the validation you pass is `unavailable`.
   */
  async resolve(input: TaxResolverInput): Promise<TaxDecision> {
    const { vatNumber, vatNumberValidation: known } = input.customer;
    const decide = (vatNumberValidation: VatNumberValidation | undefined) =>
      resolveVat({
        ...input,
        seller: this.#seller,
        customer: { ...input.customer, vatNumberValidation },
      });
    const decision = decide(this.#validator && known?.status === 'unavailable' ? undefined : known);
    if (
      !this.#validator ||
      !vatNumber ||
      decision.status !== 'missing_information' ||
      decision.reasonCode !== 'VAT_NUMBER_NOT_VALIDATED'
    ) {
      return decision;
    }
    return decide(await this.#validator.validate(vatNumber));
  }
}
