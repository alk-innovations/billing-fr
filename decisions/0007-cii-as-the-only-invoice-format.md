# 0007. CII as the only invoice format

Date: 2026-12-29. Status: accepted.

## Context

French platforms must accept three formats: UBL, CII and Factur-X. All three carry the same
semantic model, EN 16931, with the extra French rules published by the FNFE-MPE. Some providers also
offer their own JSON.

| Format | Assessment |
|---|---|
| UBL | Same content as CII. Invoices and credit notes are two different documents. |
| CII | One document for invoices and credit notes. It is also the XML inside Factur-X. |
| Factur-X | A PDF/A-3 with the CII inside. Needs a PDF library, fonts and colour profiles. |
| Provider JSON | Simple, but ties the mapping to one provider, and may change with its API. |

Stripe already produces a PDF for people to read. Making another one would create a second document
with the same number.

## Decision

`toCii` writes CII D22B, profile EN 16931, and nothing else. It takes an `ElectronicInvoice`, a model
that names no format and no provider. The XML is built with a few functions rather than a library:
the document has a fixed structure, and the writer only needs to escape text.

## Consequences

- The official rules are Schematron files under the EUPL. They are not copied into this repository.
  The tests compare the output with sample files that passed them, and `pnpm validate:cii` sends
  those samples to a public validator that applies the same rules.
- A provider that only accepts UBL would need another writer, from the same model.
- Valid XML does not make an invoice compliant by itself. It still has to go through an accredited
  platform, to a buyer who exists in the directory, on time.
