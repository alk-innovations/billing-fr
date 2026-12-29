import { InMemorySubmissionStore } from '../../../src/invoicing/submission-store.ts';
import { describeSubmissionStore } from '../../support/submission-store-contract.ts';

let now = 0;
describeSubmissionStore(
  'InMemorySubmissionStore',
  new InMemorySubmissionStore({ now: () => now }),
  () => {
    now += 61_000;
  },
);
