/** Why a validation service could not answer. */
export type VatNumberUnavailableReason =
  | 'service_unavailable'
  | 'member_state_unavailable'
  | 'rate_limited'
  | 'timeout'
  | 'network_error'
  | 'unexpected_response';

/**
 * Outcome of checking a VAT number. `unavailable` proves nothing: it must be read neither as valid
 * nor as invalid.
 */
export type VatNumberValidation =
  | {
      readonly status: 'valid' | 'invalid';
      /** Number that was checked, prefix included. */
      readonly vatNumber: string;
      /**
       * When the service answered (ISO 8601), or `null` when that is not known. Keep it: it is part
       * of the evidence.
       */
      readonly checkedAt: string | null;
      /** Service or person that answered, for example `vies`. */
      readonly source: string;
      /** Consultation number, when the service gives one. It proves that the check was made. */
      readonly consultationNumber?: string;
    }
  | {
      readonly status: 'unavailable';
      readonly vatNumber: string;
      readonly checkedAt: string | null;
      readonly source: string;
      readonly reason: VatNumberUnavailableReason;
    };

/** Checks that a VAT number exists. Implement it to plug in another service or a cache. */
export interface VatNumberValidator {
  /**
   * Checks a number. Implementations must resolve with `unavailable` rather than reject when the
   * service cannot answer.
   */
  validate(vatNumber: string): Promise<VatNumberValidation>;
}
