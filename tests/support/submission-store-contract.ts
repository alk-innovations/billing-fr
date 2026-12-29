import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { SubmissionStore } from '../../src/invoicing/submission-store.ts';

/** Guarantees every submission store must give, whatever it is backed by. */
export function describeSubmissionStore(
  name: string,
  submissions: SubmissionStore,
  expireLeases: () => Promise<void> | void,
): void {
  describe(name, () => {
    let key = '';
    beforeEach(() => {
      key = `own:test:in_${randomUUID()}`;
    });
    const begin = (contentHash = 'hash') =>
      submissions.begin({ key, contentHash, leaseSeconds: 60 });

    it('lets a single worker send a document', async () => {
      const results = await Promise.all(Array.from({ length: 20 }, () => begin()));
      expect(results.filter((result) => result.status === 'started')).toHaveLength(1);
      expect(results.filter((result) => result.status === 'in_progress')).toHaveLength(19);
    });

    it('remembers what was submitted, and spots a key reused for another content', async () => {
      const start = await begin();
      if (start.status !== 'started') return expect.unreachable();
      await submissions.finish({
        key,
        leaseToken: start.leaseToken,
        outcome: { status: 'submitted', providerReference: '42' },
      });
      expect(await begin()).toEqual({ status: 'submitted', providerReference: '42' });
      expect(await begin('other hash')).toEqual({ status: 'conflict' });
    });

    it('starts again, even with a corrected content, when nothing was sent', async () => {
      const start = await begin();
      if (start.status !== 'started') return expect.unreachable();
      await submissions.finish({
        key,
        leaseToken: start.leaseToken,
        outcome: { status: 'not_sent' },
      });
      expect(await begin('corrected')).toMatchObject({ status: 'started' });
    });

    it('asks a single worker to reconcile an uncertain submission', async () => {
      expect((await begin()).status).toBe('started');
      await expireLeases();
      const results = await Promise.all(Array.from({ length: 10 }, () => begin()));
      expect(results.filter((result) => result.status === 'uncertain')).toHaveLength(1);
      expect(results.filter((result) => result.status === 'in_progress')).toHaveLength(9);
    });

    it('lets a changed document be reconciled after a worker died, then sent', async () => {
      expect((await begin('v1')).status).toBe('started');
      expect(await begin('v2')).toEqual({ status: 'conflict' });
      await expireLeases();
      const takeover = await begin('v2');
      expect(takeover).toMatchObject({ status: 'uncertain', contentChanged: true });
      if (takeover.status !== 'uncertain') return expect.unreachable();
      await submissions.finish({
        key,
        leaseToken: takeover.leaseToken,
        outcome: { status: 'not_sent' },
      });
      expect(await begin('v2')).toMatchObject({ status: 'started' });
    });

    it('only sends a submitted document again once it was reopened', async () => {
      const start = await begin();
      if (start.status !== 'started') return expect.unreachable();
      expect(await submissions.reopen({ key, providerReference: '42' })).toBe(false);
      const outcome = { status: 'submitted', providerReference: '42' } as const;
      await submissions.finish({ key, leaseToken: start.leaseToken, outcome });
      expect(await submissions.reopen({ key, providerReference: '43' })).toBe(false);
      expect(await begin()).toMatchObject({ status: 'submitted' });
      expect(await submissions.reopen({ key, providerReference: '42' })).toBe(true);
      expect(await submissions.reopen({ key, providerReference: '42' })).toBe(false);
      expect(await begin('corrected')).toMatchObject({ status: 'started' });
    });

    it('renews the lease of the worker that still owns the document', async () => {
      const start = await begin();
      if (start.status !== 'started') return expect.unreachable();
      const renew = (leaseToken: string) =>
        submissions.renew({ key, leaseToken, leaseSeconds: 60 });
      expect(await renew(randomUUID())).toBe(false);
      expect(await renew(start.leaseToken)).toBe(true);
      expect(await begin()).toEqual({ status: 'in_progress' });
      // Once the lease ended, it is too late, even if nobody took over.
      await expireLeases();
      expect(await renew(start.leaseToken)).toBe(false);
      const takeover = await begin();
      if (takeover.status !== 'uncertain') return expect.unreachable();
      expect(await renew(start.leaseToken)).toBe(false);
      await submissions.finish({
        key,
        leaseToken: takeover.leaseToken,
        outcome: { status: 'submitted', providerReference: '42' },
      });
      expect(await renew(takeover.leaseToken)).toBe(false);
    });

    it('treats an attempt whose worker died as uncertain, and ignores that worker', async () => {
      const start = await begin();
      if (start.status !== 'started') return expect.unreachable();
      await expireLeases();
      const takeover = await begin();
      expect(takeover.status).toBe('uncertain');
      await submissions.finish({
        key,
        leaseToken: start.leaseToken,
        outcome: { status: 'submitted', providerReference: 'stale' },
      });
      expect(await begin()).toEqual({ status: 'in_progress' });
    });
  });
}
