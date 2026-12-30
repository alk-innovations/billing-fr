import { BillingFRError } from '../../core/errors.ts';
import { parseVatNumber } from './identifiers.ts';
import type {
  VatNumberUnavailableReason,
  VatNumberValidation,
  VatNumberValidator,
} from './vat-number-validator.ts';

const VIES_ENDPOINT = 'https://ec.europa.eu/taxation_customs/vies/rest-api';

/** Options of {@link ViesVatNumberValidator}. */
export interface ViesOptions {
  /**
   * Your own VAT number. When it is given, VIES returns a consultation number, which is the proof
   * that you checked the customer's number on that date.
   */
  readonly requesterVatNumber?: string;
  /** Maximum duration of a call, in milliseconds. Defaults to 10 seconds. */
  readonly timeoutMs?: number;
  /** Replacement for the global `fetch`, for tests or a proxy. */
  readonly fetch?: typeof globalThis.fetch;
}

interface ViesResponse {
  readonly valid?: unknown;
  readonly requestDate?: unknown;
  readonly requestIdentifier?: unknown;
  readonly actionSucceed?: unknown;
  readonly errorWrappers?: ReadonlyArray<{ readonly error?: unknown }>;
}

const REASONS: Readonly<Record<string, VatNumberUnavailableReason>> = {
  SERVICE_UNAVAILABLE: 'service_unavailable',
  MS_UNAVAILABLE: 'member_state_unavailable',
  TIMEOUT: 'timeout',
  GLOBAL_MAX_CONCURRENT_REQ: 'rate_limited',
  GLOBAL_MAX_CONCURRENT_REQ_TIME: 'rate_limited',
  MS_MAX_CONCURRENT_REQ: 'rate_limited',
  MS_MAX_CONCURRENT_REQ_TIME: 'rate_limited',
  INVALID_REQUESTER_INFO: 'request_refused',
  IP_BLOCKED: 'request_refused',
  VAT_BLOCKED: 'request_refused',
};

/**
 * Validator backed by VIES, the European Commission's VAT number service.
 *
 * Only the VAT numbers are sent. The name and address VIES returns are ignored, so that no personal
 * data is kept by accident.
 *
 * API contract: https://ec.europa.eu/assets/taxud/vow-information/swagger_publicVAT.yaml
 */
export class ViesVatNumberValidator implements VatNumberValidator {
  readonly #requester: { readonly prefix: string; readonly number: string } | undefined;
  readonly #timeoutMs: number;
  readonly #fetch: typeof globalThis.fetch;

  constructor(options: ViesOptions = {}) {
    if (options.requesterVatNumber !== undefined) {
      this.#requester = parseVatNumber(options.requesterVatNumber);
      if (!this.#requester) {
        throw new BillingFRError(
          'INVALID_CONFIGURATION',
          'requesterVatNumber is not a well-formed EU VAT number.',
        );
      }
    }
    this.#timeoutMs = options.timeoutMs ?? 10_000;
    this.#fetch = options.fetch ?? globalThis.fetch;
  }

  async validate(vatNumber: string): Promise<VatNumberValidation> {
    const parsed = parseVatNumber(vatNumber);
    const base = {
      vatNumber: parsed?.normalized ?? vatNumber,
      checkedAt: new Date().toISOString(),
    };
    // A malformed number cannot exist, so there is no need to send it.
    if (!parsed) return { ...base, status: 'invalid', source: 'format' };

    const unavailable = (reason: VatNumberUnavailableReason): VatNumberValidation => ({
      ...base,
      status: 'unavailable',
      source: 'vies',
      reason,
    });

    let body: ViesResponse;
    try {
      const response = await this.#fetch(`${VIES_ENDPOINT}/check-vat-number`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          countryCode: parsed.prefix,
          vatNumber: parsed.number,
          ...(this.#requester && {
            requesterMemberStateCode: this.#requester.prefix,
            requesterNumber: this.#requester.number,
          }),
        }),
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
      if (response.status === 429) return unavailable('rate_limited');
      if (response.status >= 500) return unavailable('service_unavailable');
      const parsedBody: unknown = await response.json();
      if (typeof parsedBody !== 'object' || parsedBody === null) {
        return unavailable('unexpected_response');
      }
      body = parsedBody;
    } catch (error) {
      if (error instanceof SyntaxError) return unavailable('unexpected_response');
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      return unavailable(timedOut ? 'timeout' : 'network_error');
    }

    // VIES reports its outages with HTTP 200 and no `valid` field. Reading a missing field as
    // "invalid" would refuse genuine customers each time a member state is down.
    if (typeof body.valid !== 'boolean') {
      const code = body.errorWrappers?.[0]?.error;
      if (code === 'INVALID_INPUT') return { ...base, status: 'invalid', source: 'vies' };
      return unavailable((typeof code === 'string' && REASONS[code]) || 'unexpected_response');
    }

    return {
      ...base,
      status: body.valid ? 'valid' : 'invalid',
      source: 'vies',
      ...(typeof body.requestDate === 'string' && { checkedAt: body.requestDate }),
      ...(typeof body.requestIdentifier === 'string' &&
        body.requestIdentifier !== '' && { consultationNumber: body.requestIdentifier }),
    };
  }
}
