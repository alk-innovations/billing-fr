/**
 * Stable, machine-readable error codes. Codes are part of the public API: a code is never reused
 * with another meaning, and removing one is a breaking change.
 */
export const STRIPE_FRANCE_ERROR_CODES = [
  'INVALID_ARGUMENT',
  'INVALID_AMOUNT',
  'INVALID_DATE',
  'UNSUPPORTED_CURRENCY',
  'INVALID_CONFIGURATION',
  'TAX_DECISION_NOT_APPLICABLE',
  'INCOMPATIBLE_TAX_CONFIGURATION',
  'STRIPE_OBJECT_NOT_EXPANDED',
  'STRIPE_OBJECT_UNSUPPORTED',
  'TAX_PLAN_STALE',
  'INVOICE_INVALID',
  'WEBHOOK_SIGNATURE_INVALID',
  'WEBHOOK_MODE_MISMATCH',
  'WEBHOOK_ACCOUNT_MISMATCH',
  'PROVIDER_AUTHENTICATION_FAILED',
  'PROVIDER_ACCESS_DENIED',
  'PROVIDER_ENVIRONMENT_MISMATCH',
  'PROVIDER_REQUEST_REJECTED',
  'PROVIDER_RATE_LIMITED',
  'PROVIDER_UNAVAILABLE',
  'PROVIDER_NETWORK_ERROR',
  'PROVIDER_RESPONSE_INVALID',
  'PROVIDER_CAPABILITY_UNSUPPORTED',
  'SUBMISSION_OUTCOME_UNKNOWN',
] as const;

/** One of {@link STRIPE_FRANCE_ERROR_CODES}. */
export type StripeFranceErrorCode = (typeof STRIPE_FRANCE_ERROR_CODES)[number];

/** Structured, non-sensitive context attached to an error. */
export type ErrorDetails = Readonly<Record<string, string | number | boolean | null>>;

/** Options accepted by {@link StripeFranceError}. */
export interface StripeFranceErrorOptions {
  /** What the developer or operator should do next. */
  readonly remediation?: string;
  /** Non-sensitive context. Never put customer data, invoice content or credentials here. */
  readonly details?: ErrorDetails;
  /** Underlying error. */
  readonly cause?: unknown;
  /**
   * `true` only when repeating the exact same call is known to be safe and may succeed.
   * `SUBMISSION_OUTCOME_UNKNOWN` is never retryable: reconcile first.
   */
  readonly retryable?: boolean;
}

/**
 * The only error class thrown by this library.
 *
 * Switch on {@link StripeFranceError.code}, never on the message: messages may change in any
 * release. Messages never contain customer data or credentials.
 */
export class StripeFranceError extends Error {
  override readonly name = 'StripeFranceError';
  /** Stable machine-readable code. */
  readonly code: StripeFranceErrorCode;
  /** What to do next, when the library knows. */
  readonly remediation: string | undefined;
  /** Non-sensitive structured context. */
  readonly details: ErrorDetails;
  /** Whether repeating the same call is safe and may succeed. */
  readonly retryable: boolean;

  constructor(
    code: StripeFranceErrorCode,
    message: string,
    options: StripeFranceErrorOptions = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.code = code;
    this.remediation = options.remediation;
    this.details = options.details ?? {};
    this.retryable = options.retryable ?? false;
  }
}

/**
 * Type guard for {@link StripeFranceError}. Works across the ESM and CommonJS builds, where
 * `instanceof` would fail if both were loaded in one process.
 */
export function isStripeFranceError(error: unknown): error is StripeFranceError {
  return (
    error instanceof Error &&
    error.name === 'StripeFranceError' &&
    'code' in error &&
    (STRIPE_FRANCE_ERROR_CODES as readonly unknown[]).includes(error.code)
  );
}
