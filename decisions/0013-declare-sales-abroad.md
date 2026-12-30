# 0013. Declare sales to businesses abroad, do not deliver them

Date: 2026-12-30. Status: accepted.

## Context

A sale to a business established abroad is not e-invoiced. Its data must be reported to the administration (CGI,
art. 290). SUPER PDP offers two ways: hand over the invoice, with `processing_rule=B2BInt`, or declare its data, with
`b2bint_invoices`.

The library used the first way. The sandbox showed that it cannot work for ordinary customers:

- without an electronic address of the customer, the invoice is invalid (rule BR-FR-12);
- with one, SUPER PDP tries to deliver the invoice to it, and the invoice is invalid when the customer cannot
  receive French invoices.

## Decision

- `submitInvoice` declares invoices with the scope `B2BINT`. Nothing else changes for the caller: same method, same
  store, same guarantee that each sale is sent once.
- The reference starts with `b2bint:`, since declarations have their own numbers.
- The events of the report that holds the declaration stand for its own. Only a rejection by the administration is
  `invalid`, which allows a correction. No rejection was ever seen, so either sign of one counts: the status of the
  declaration, or an event of its report.
- A declaration the administration rejected is deleted before it is created again, as SUPER PDP asks.
- A SIREN takes the place of the VAT number of a business that has none, as in French Guiana: rule G2.33 of the
  official specification asks for another identifier.

## Consequences

- The customer receives nothing from the platform. It gets the PDF, as before.
- `listInvoiceEvents` does not return declarations: SUPER PDP has no list of events that includes them.
- A declaration has no price for several units. A unit price that does not divide is rounded to six decimals. When
  that changes the amount of the line, the line is declared as one unit at its full price.
- `findInvoice` also looks among invoices, since version 0.1 sent these sales there.
