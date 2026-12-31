/**
 * Why there is no answer.
 *
 * - `not_checked`: nobody has asked yet, the check is still running, or Stripe could not check the
 *   number and never asks again.
 * - `request_refused`: the service answers others but refuses your requests, for example because
 *   your own VAT number is unknown to it or your IP address is blocked. It lasts until you act.
 * - `unexpected_response`: the answer could not be understood. It may be a page of maintenance, or
 *   a service that changed.
 * - The others are outages, and end by themselves. `network_error` and `timeout` can also come from
 *   your own network, and then last until you act.
 */
export type VatNumberUnavailableReason =
  | 'not_checked'
  | 'request_refused'
  | 'service_unavailable'
  | 'member_state_unavailable'
  | 'rate_limited'
  | 'timeout'
  | 'network_error'
  | 'unexpected_response';

const OUTAGES: Readonly<Record<VatNumberUnavailableReason, boolean>> = {
  not_checked: false,
  request_refused: false,
  service_unavailable: true,
  member_state_unavailable: true,
  rate_limited: true,
  timeout: true,
  network_error: true,
  unexpected_response: false,
};

/** Whether the service will answer again without anybody acting. */
export function isOutage(reason: VatNumberUnavailableReason): boolean {
  return OUTAGES[reason] === true;
}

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
