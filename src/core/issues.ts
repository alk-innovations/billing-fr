/**
 * A problem found in some data. Issues are returned, not thrown, so that a caller can show all of
 * them at once.
 */
export interface Issue<Code extends string = string> {
  /** Stable machine-readable code. */
  readonly code: Code;
  /** `error` blocks the operation; `warning` is worth a look but does not block. */
  readonly severity: 'error' | 'warning';
  /** Path of the offending field, for example `buyer.siren` or `lines[2].netAmount`. */
  readonly path: string;
  /** What is wrong. Never contains the offending value, which may be personal data. */
  readonly message: string;
  /** How to fix it. */
  readonly remediation: string;
}
