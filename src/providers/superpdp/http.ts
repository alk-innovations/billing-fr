import { backoffDelay } from '../../core/backoff.ts';
import { BillingFRError, isBillingFRError } from '../../core/errors.ts';

const BASE_URL = 'https://api.superpdp.tech';

/** A request that was made, for your logs. It never holds a payload, a query or a credential. */
export interface SuperPdpRequestLog {
  readonly method: string;
  /** Path without its query, such as `/v1.beta/invoices/123`. */
  readonly path: string;
  /** `null` when no response came back. */
  readonly status: number | null;
  readonly durationMs: number;
  /** 1 for the first attempt. */
  readonly attempt: number;
}

/** Credentials and settings of the SUPER PDP client. */
export interface SuperPdpClientOptions {
  /** OAuth 2.0 credentials of an application created in SUPER PDP. */
  readonly clientId: string;
  readonly clientSecret: string;
  /** Maximum duration of a request, in milliseconds. Defaults to 30 seconds. */
  readonly timeoutMs?: number;
  /** Number of times a safe request is repeated after a temporary failure. Defaults to 3. */
  readonly maxRetries?: number;
  /**
   * Attach the explanations of SUPER PDP to errors, as their `cause`. Defaults to `false`, because
   * they may quote the invoice and end up in your logs.
   */
  readonly includeProviderMessages?: boolean;
  /** Called after each request. Use it for logs and metrics. */
  readonly onRequest?: (request: SuperPdpRequestLog) => void;
  /** Replacement for the global `fetch`, for tests or a proxy. */
  readonly fetch?: typeof globalThis.fetch;
}

/** A request to the API. */
export interface SuperPdpRequest {
  readonly method: 'GET' | 'POST' | 'DELETE';
  readonly path: string;
  readonly query?: Readonly<Record<string, string | number | null | undefined>>;
  readonly body?: { readonly contentType: string; readonly content: string };
  /**
   * What happens if the request reaches the server twice.
   *
   * - `safe`: nothing. It is repeated after any temporary failure.
   * - `once`: a duplicate. It is only repeated when the server certainly refused it, and an
   *   ambiguous failure becomes `SUBMISSION_OUTCOME_UNKNOWN`.
   */
  readonly repeat: 'safe' | 'once';
  /** Awaited right before each attempt, once the token is there. When it throws, nothing is sent. */
  readonly beforeSending?: (() => Promise<void>) | undefined;
}

interface Failure {
  readonly error: BillingFRError;
  /** The server certainly did not take the request into account. */
  readonly refused: boolean;
  readonly retryAfterMs?: number;
}

type Outcome = { readonly body: unknown } | Failure;

/** A token is replaced this long before it expires. */
const TOKEN_MARGIN_MS = 60_000;
const LONGEST_WAIT_MS = 60_000;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** HTTP client with authentication, timeouts, safe retries and structured errors. */
export class SuperPdpClient {
  readonly #options: SuperPdpClientOptions;
  readonly #fetch: typeof globalThis.fetch;
  #token: Promise<{ readonly value: string; readonly expiresAt: number }> | undefined;

  constructor(options: SuperPdpClientOptions) {
    if (!options.clientId || !options.clientSecret) {
      throw new BillingFRError('INVALID_CONFIGURATION', 'clientId and clientSecret are required.', {
        remediation: 'Create an application in SUPER PDP and pass its credentials.',
      });
    }
    this.#options = options;
    this.#fetch = options.fetch ?? globalThis.fetch;
  }

  /** Sends a request and returns the JSON of the response. */
  async request(request: SuperPdpRequest): Promise<unknown> {
    const maxRetries = this.#options.maxRetries ?? 3;
    let renewed = false;
    for (let attempt = 1; ; attempt += 1) {
      const outcome = await this.#attempt(request, attempt);
      if ('body' in outcome) return outcome.body;
      const { error, refused, retryAfterMs } = outcome;
      if (error.code === 'PROVIDER_AUTHENTICATION_FAILED' && !renewed) {
        // The token may have been revoked before its end. A new one is worth one more attempt.
        renewed = true;
        this.#token = undefined;
        continue;
      }
      if (request.repeat === 'once' && !refused) {
        throw new BillingFRError(
          'SUBMISSION_OUTCOME_UNKNOWN',
          'SUPER PDP may have received the request without confirming it.',
          {
            cause: error,
            details: error.details,
            remediation: 'Look for the document before sending it again.',
          },
        );
      }
      if (!error.retryable || attempt > maxRetries) throw error;
      const delay = retryAfterMs ?? backoffDelay(attempt, { baseMs: 500, maxMs: 10_000 });
      // A long wait is for the caller to plan, not for a request to hang.
      if (delay > LONGEST_WAIT_MS) throw error;
      await wait(delay);
    }
  }

  async #attempt(request: SuperPdpRequest, attempt: number): Promise<Outcome> {
    let token: string;
    try {
      token = await this.#accessToken(attempt);
    } catch (error) {
      if (!isBillingFRError(error)) throw error;
      // The request itself was never sent.
      return { refused: true, error };
    }
    await request.beforeSending?.();
    const url = new URL(request.path, BASE_URL);
    for (const [name, value] of Object.entries(request.query ?? {})) {
      if (value !== null && value !== undefined) url.searchParams.set(name, String(value));
    }
    return this.#exchange(url, attempt, {
      method: request.method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/json',
        ...(request.body && { 'content-type': request.body.contentType }),
      },
      ...(request.body && { body: request.body.content }),
    });
  }

  async #accessToken(attempt: number): Promise<string> {
    const current = await this.#token?.catch(() => undefined);
    if (current && current.expiresAt - TOKEN_MARGIN_MS > Date.now()) return current.value;
    // Concurrent requests share one renewal.
    const renewal = this.#requestToken(attempt);
    this.#token = renewal;
    return (await renewal).value;
  }

  async #requestToken(attempt: number) {
    const requestedAt = Date.now();
    const outcome = await this.#exchange(new URL('/oauth2/token', BASE_URL), attempt, {
      method: 'POST',
      headers: { accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: this.#options.clientId,
        client_secret: this.#options.clientSecret,
      }),
    });
    if ('error' in outcome) throw outcome.error;
    const { access_token: value, expires_in: seconds } = asRecord(outcome.body);
    if (typeof value !== 'string' || typeof seconds !== 'number') throw invalidResponse();
    return { value, expiresAt: requestedAt + seconds * 1000 };
  }

  async #exchange(url: URL, attempt: number, init: RequestInit): Promise<Outcome> {
    const startedAt = Date.now();
    const log = (status: number | null) =>
      this.#options.onRequest?.({
        method: init.method ?? 'GET',
        path: url.pathname,
        status,
        durationMs: Date.now() - startedAt,
        attempt,
      });
    let response: Response;
    let text: string;
    try {
      response = await this.#fetch(url, {
        ...init,
        signal: AbortSignal.timeout(this.#options.timeoutMs ?? 30_000),
        // Credentials and invoices must not follow a redirection to another server.
        redirect: 'error',
      });
      text = await response.text();
    } catch (cause) {
      log(null);
      return {
        refused: false,
        error: new BillingFRError(
          'PROVIDER_NETWORK_ERROR',
          'SUPER PDP did not answer, or not in time.',
          { cause, retryable: true },
        ),
      };
    }
    log(response.status);
    // A deletion has nothing to answer.
    const body = response.status === 204 ? null : parseJson(text);
    if (response.ok) {
      return body === undefined ? { refused: false, error: invalidResponse() } : { body };
    }
    return failureOf(response, body, this.#options.includeProviderMessages ?? false);
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Reads an object of a response without trusting its shape. */
export function asRecord(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

export function invalidResponse(): BillingFRError {
  return new BillingFRError(
    'PROVIDER_RESPONSE_INVALID',
    'SUPER PDP answered in an unexpected format.',
    { remediation: 'Check for a new version of this library: the API may have changed.' },
  );
}

function failureOf(response: Response, body: unknown, includeMessage: boolean): Failure {
  const { status } = response;
  const { code, message } = asRecord(body);
  const details = { status, ...(typeof code === 'number' && { providerCode: code }) };
  const cause = includeMessage && typeof message === 'string' ? { cause: new Error(message) } : {};
  if (status === 429 || status === 412) {
    const retryAfter = Number(response.headers.get('retry-after') ?? Number.NaN);
    return {
      refused: true,
      ...(Number.isFinite(retryAfter) && { retryAfterMs: Math.max(0, retryAfter) * 1000 }),
      error: new BillingFRError(
        'PROVIDER_RATE_LIMITED',
        'SUPER PDP refused the request for now: too many requests.',
        {
          details: { ...details, retryAfter: Number.isFinite(retryAfter) ? retryAfter : null },
          retryable: true,
        },
      ),
    };
  }
  if (status === 401) {
    return {
      refused: true,
      error: new BillingFRError(
        'PROVIDER_AUTHENTICATION_FAILED',
        'SUPER PDP refused the credentials.',
        {
          details,
          remediation: 'Check clientId and clientSecret, and that they were not revoked.',
        },
      ),
    };
  }
  if (status === 403) {
    return {
      refused: true,
      error: new BillingFRError('PROVIDER_ACCESS_DENIED', 'SUPER PDP denied access.', {
        ...cause,
        details,
        remediation: 'Check that the application is linked to a verified company.',
      }),
    };
  }
  if (status >= 500) {
    return {
      refused: false,
      error: new BillingFRError('PROVIDER_UNAVAILABLE', 'SUPER PDP failed temporarily.', {
        ...cause,
        details,
        retryable: true,
      }),
    };
  }
  return {
    refused: true,
    error: new BillingFRError('PROVIDER_REQUEST_REJECTED', 'SUPER PDP rejected the request.', {
      ...cause,
      details,
      remediation:
        'Correct the data. Set includeProviderMessages to read why, which may quote the invoice.',
    }),
  };
}
