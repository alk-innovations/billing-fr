import type { SellerTaxProfile, TaxDecision, TaxInput } from './decision.ts';
import { resolveTax } from './resolve.ts';
import type { VatNumberValidator } from './validation/vat-number-validator.ts';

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
   * Same as `resolveTax`. The validator is only called when the decision depends on it: a customer
   * in France, overseas or outside the EU never causes a network request.
   */
  async resolve(input: TaxResolverInput): Promise<TaxDecision> {
    const decision = resolveTax({ ...input, seller: this.#seller });
    const { vatNumber, vatNumberValidation } = input.customer;
    if (
      !this.#validator ||
      !vatNumber ||
      vatNumberValidation ||
      decision.status !== 'missing_information' ||
      decision.reasonCode !== 'VAT_NUMBER_NOT_VALIDATED'
    ) {
      return decision;
    }
    return resolveTax({
      ...input,
      seller: this.#seller,
      customer: {
        ...input.customer,
        vatNumberValidation: await this.#validator.validate(vatNumber),
      },
    });
  }
}
