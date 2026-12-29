import { assertMinorUnits } from '../core/money.ts';

/** EUR 10,000 excluding VAT, in cents: directive 2006/112/EC, art. 59c. */
export const EU_CONSUMER_THRESHOLD = 1_000_000;

/** Turnover excluding VAT with consumers of all the other member states, in euro cents. */
export interface EuConsumerTurnover {
  /** Electronic services and intra-EU distance sales of goods, last calendar year. */
  readonly previousYear: number;
  /** Same, since 1 January, without the sale at hand. */
  readonly currentYear: number;
  /** The sale at hand. */
  readonly sale: number;
}

/**
 * Whether a sale to a consumer of another member state must be taxed in the country of the
 * customer because of the EUR 10,000 threshold. The sale that crosses it is already concerned, and
 * so is every other sale of the same day: French law switches "à compter du jour de ce dépassement"
 * (CGI, art. 259 D, II, 1).
 *
 * It says nothing about the option for taxation at destination, nor about the One Stop Shop: a
 * seller who joined it is taxed at destination from the first euro.
 */
export function exceedsEuConsumerThreshold(turnover: EuConsumerTurnover): boolean {
  for (const amount of [turnover.previousYear, turnover.currentYear, turnover.sale]) {
    assertMinorUnits(amount);
  }
  return (
    turnover.previousYear > EU_CONSUMER_THRESHOLD ||
    turnover.currentYear + turnover.sale > EU_CONSUMER_THRESHOLD
  );
}
