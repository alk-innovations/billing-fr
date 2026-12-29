# Tasks

Exemple SaaS SAS is a company established in Paris. It charges VAT and sells a software subscription with
Stripe Billing. Prices do not contain the VAT. It does not sell to consumers of other countries.

Install and use `@alk-innovations/stripe-france`. Write everything in `src/billing.ts`, with exactly
these exports. `Stripe` is the type of the official SDK, `CustomerRecord` comes from `src/customers.ts`.

1. **Decide.** `decideVat(stripe: Stripe, record: CustomerRecord, date: Date): Promise<VatAnswer>`
   reads the customer in Stripe, address and VAT numbers included, and answers:

   ```text
   VatAnswer = { rate: number | null, reverseCharge: boolean, ask: string[] }
   ```

   `rate` is the percentage, or `null` when no VAT is charged or when it is not known. `ask` lists the
   facts that are missing, with the names the library uses, and is empty when the answer is complete. It
   must work for customers in Guadeloupe and in Monaco, and for associations. No VAT number is checked
   online.

2. **Fix a subscription.** `reviewSubscription(stripe: Stripe, record: CustomerRecord, subscriptionId: string,
   options: { apply: boolean }): Promise<'up_to_date' | 'change' | 'blocked'>` compares an existing
   subscription, which may use Stripe Tax, with the VAT due today. It changes the subscription only with
   `apply: true`, and only when that is possible.

3. **Convert an invoice.** `convertInvoice(stripe: Stripe, record: CustomerRecord, invoiceId: string):
   Promise<{ xml: string | null, problems: string[] }>` turns a finalized invoice to a French company into
   the XML of an electronic invoice, or lists the codes of the problems. The electronic address of the
   customer is `{ scheme: '0225', value: <SIREN of the customer> }`.

4. **Check a credit note.** `checkCreditNote(stripe: Stripe, record: CustomerRecord, creditNoteId: string):
   Promise<string[]>` returns the codes of the errors that prevent sending it, or an empty list.

5. **Send.** `sendInvoice(stripe: Stripe, record: CustomerRecord, invoiceId: string): Promise<string>` sends
   an invoice through the sandbox of SUPER PDP and returns the reference the platform gave. Two calls
   must send it once. Read `SUPERPDP_CLIENT_ID` and `SUPERPDP_CLIENT_SECRET` from the environment when it
   is called. A store in memory is enough here.

6. **Receive webhooks.** `receive(stripe: Stripe, payload: string, signature: string | null):
   Promise<200 | 400>` returns the HTTP status to answer. The secret is `STRIPE_WEBHOOK_SECRET`, read when
   it is called. `work(stripe: Stripe, onInvoice: (invoiceId: string) => Promise<void>): Promise<void>`
   processes the events that are waiting, and calls `onInvoice` for each finalized invoice. An event
   delivered twice is processed once. A store in memory is enough here.

The seller: SIREN 100000009, VAT number FR88100000009, 1 rue de l’Exemple, 75001 Paris, electronic address
`{ scheme: '0225', value: '100000009' }`, small company, VAT due when payments are received, « SAS au capital
de 1 000 EUR – RCS Paris 100 000 009 », « Pénalités de retard : trois fois le taux d’intérêt légal, dès
l’échéance. », « Pas d’escompte pour paiement anticipé. »

`pnpm typecheck` must pass. Do not call Stripe or SUPER PDP.
