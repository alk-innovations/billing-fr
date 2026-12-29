/** What the application knows about its customers, and Stripe does not. */
export type LegalForm = 'company' | 'association' | 'individual';

export interface CustomerRecord {
  readonly stripeCustomerId: string;
  readonly legalForm: LegalForm;
  /** `null` until the customer answered. */
  readonly isSubjectToVat: boolean | null;
}
