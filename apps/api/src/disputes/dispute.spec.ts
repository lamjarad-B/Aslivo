import { describe, expect, it, vi, beforeEach } from 'vitest';
import { PLATFORM_ENTITY_ID, type LedgerEntryDraft } from '@aslivo/domain';
import { DisputeService } from './dispute.service';
import type { Db } from '../database/database.module';

/**
 * Resolving a dispute is the moment money leaves.
 *
 * The entries have to be written in the same transaction as the status change:
 * two transactions leave a window in which the dispute reads as settled — which
 * unfreezes the operator's payout — while nothing has been debited. The ledger
 * is append-only, so an entry missed in that window could never be placed where
 * it belongs.
 *
 * Built by hand rather than through the Nest container. What is under test is
 * which entries are written and against whom, and a real module would drag in
 * PostgreSQL to prove nothing extra.
 */

const DISPUTE_ID = 'd1000000-0000-0000-0000-000000000001';
const OPERATOR_ID = '0b000000-0000-0000-0000-000000000002';
const BOOKING_ID = 'b0000000-0000-0000-0000-000000000003';
const ADMIN_ID = 'ad000000-0000-0000-0000-000000000004';

/** A 1000 MAD booking at the 22 % concierge rate. */
const BOOKING = {
  remaining: 100_000,
  discount: 0,
  funded: 0,
  grossAmountCents: 100_000,
  commissionCents: 22_000,
  operatorId: OPERATOR_ID,
};

function fakeDb(disputeStatus = 'IN_REVIEW', updatedRows = 1) {
  const executed: unknown[] = [];

  // Two selects in order: the dispute, then the booking.
  const results = [
    [{ id: DISPUTE_ID, bookingId: BOOKING_ID, operatorId: OPERATOR_ID, status: disputeStatus }],
    [BOOKING],
  ];
  let call = 0;

  const chain = {
    select: () => chain,
    from: () => chain,
    where: () => chain,
    limit: () => Promise.resolve(results[call++] ?? []),
    update: () => chain,
    set: () => chain,
    // The guarded status update: one row when the dispute was still open,
    // none when a concurrent resolution got there first.
    returning: () => Promise.resolve(updatedRows > 0 ? [{ id: DISPUTE_ID }] : []),
    execute: (query: unknown) => {
      executed.push(query);
      return Promise.resolve([]);
    },
    transaction: (run: (tx: unknown) => Promise<unknown>) => run(chain),
  };

  // `.where()` terminates an update rather than continuing to `.limit()`, so it
  // has to be thenable for `await tx.update(...).set(...).where(...)`.
  const thenableChain = new Proxy(chain, {
    get(target, prop) {
      if (prop === 'then') return undefined;
      return Reflect.get(target, prop);
    },
  });

  return { db: thenableChain as unknown as Db, executed };
}

describe('resolving a dispute', () => {
  let appended: { entries: LedgerEntryDraft[]; context: unknown }[];

  function build(status = 'IN_REVIEW', updatedRows = 1) {
    const { db, executed } = fakeDb(status, updatedRows);
    const service = new DisputeService(db);

    // The ledger is replaced so the entries can be inspected. What matters is
    // which movements are produced, not that Drizzle can insert them — the
    // repository has its own integration tests for that.
    (service as unknown as { ledger: unknown }).ledger = {
      appendWithin: vi.fn((_tx: unknown, entries: LedgerEntryDraft[], context: unknown) => {
        appended.push({ entries, context });
        return Promise.resolve(entries.length);
      }),
    };

    return { service, executed };
  }

  beforeEach(() => {
    appended = [];
  });

  it('debits the operator for a full refund', async () => {
    const { service } = build();

    const outcome = await service.resolve(
      DISPUTE_ID,
      { outcome: 'REFUND_FULL', refundCents: 100_000, note: 'Prestation non délivrée.' },
      ADMIN_ID,
    );

    expect(outcome).toMatchObject({
      status: 'RESOLVED',
      refundCents: 100_000,
      borneBy: 'OPERATOR',
    });

    const entries = appended[0]!.entries;
    const refundToCustomer = entries.find(
      (entry) =>
        entry.type === 'REFUND' && entry.direction === 'DEBIT' && entry.amountCents === 100_000,
    );

    expect(refundToCustomer?.entityId).toBe(OPERATOR_ID);
    // The commission comes back in the same proportion: keeping it whole on a
    // fully refunded booking would earn the platform more, per dirham actually
    // delivered, on the bookings that went wrong.
    expect(entries.some((e) => e.entityId === PLATFORM_ENTITY_ID && e.amountCents === 22_000)).toBe(
      true,
    );
  });

  it('returns commission in proportion to a partial refund', async () => {
    const { service } = build();

    await service.resolve(
      DISPUTE_ID,
      { outcome: 'REFUND_PARTIAL', refundCents: 50_000, note: 'Sortie écourtée.' },
      ADMIN_ID,
    );

    const entries = appended[0]!.entries;

    // Half the booking refunded, so half the commission returned: 11 000.
    expect(entries.some((e) => e.entityId === PLATFORM_ENTITY_ID && e.amountCents === 11_000)).toBe(
      true,
    );
  });

  it('charges a goodwill gesture to the platform and never the operator', async () => {
    // A goodwill gesture is a commercial decision. Charging it to an operator
    // who did nothing wrong is how operators stop trusting the platform, and
    // operator trust is the asset the whole model rests on.
    const { service } = build();

    const outcome = await service.resolve(
      DISPUTE_ID,
      { outcome: 'GOODWILL', refundCents: 20_000, note: 'Geste commercial.' },
      ADMIN_ID,
    );

    expect(outcome.borneBy).toBe('PLATFORM');

    const entries = appended[0]!.entries;

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      entityType: 'PLATFORM',
      entityId: PLATFORM_ENTITY_ID,
      direction: 'DEBIT',
      amountCents: 20_000,
    });
    expect(entries.some((entry) => entry.entityId === OPERATOR_ID)).toBe(false);
  });

  it('writes nothing to the ledger when nothing was refunded', async () => {
    const { service } = build();

    await service.resolve(
      DISPUTE_ID,
      { outcome: 'NO_REFUND', refundCents: 0, note: 'Prestation conforme à la description.' },
      ADMIN_ID,
    );

    expect(appended).toHaveLength(0);
  });

  it('refuses a refund larger than the booking', async () => {
    // A slip of a digit in a back-office form writes an entry that cannot be
    // corrected, only offset by another one somebody has to notice first.
    const { service } = build();

    await expect(
      service.resolve(
        DISPUTE_ID,
        { outcome: 'REFUND_FULL', refundCents: 1_000_000, note: 'Erreur de saisie.' },
        ADMIN_ID,
      ),
    ).rejects.toThrow(/dépasse le montant/i);

    expect(appended).toHaveLength(0);
  });

  it('refuses a partial refund of the whole amount', async () => {
    const { service } = build();

    await expect(
      service.resolve(
        DISPUTE_ID,
        { outcome: 'REFUND_PARTIAL', refundCents: 100_000, note: 'Décision.' },
        ADMIN_ID,
      ),
    ).rejects.toThrow(/partiel/i);
  });

  it('refuses to resolve a dispute already settled', async () => {
    // Reopening a resolved dispute is a second refund waiting to happen: the
    // first one cannot be un-sent.
    const { service } = build('RESOLVED');

    await expect(
      service.resolve(
        DISPUTE_ID,
        { outcome: 'NO_REFUND', refundCents: 0, note: 'Décision.' },
        ADMIN_ID,
      ),
    ).rejects.toThrow(/déjà clos/i);
  });

  it('refuses a second resolution that raced the first', async () => {
    // Both read the dispute as open; only one may write refund entries into an
    // append-only ledger. The status is re-checked in the update itself.
    const { service } = build('IN_REVIEW', 0);

    await expect(
      service.resolve(
        DISPUTE_ID,
        { outcome: 'REFUND_FULL', refundCents: 100_000, note: 'Prestation non délivrée.' },
        ADMIN_ID,
      ),
    ).rejects.toThrow(/déjà clos/i);

    expect(appended).toHaveLength(0);
  });

  it('records who decided, in the same transaction', async () => {
    // A decision that moved money and left no trace of who took it is not
    // auditable afterwards, and the audit log is append-only.
    const { service, executed } = build();

    await service.resolve(
      DISPUTE_ID,
      { outcome: 'REFUND_PARTIAL', refundCents: 30_000, note: 'Remboursement partiel.' },
      ADMIN_ID,
    );

    expect(executed).toHaveLength(2);
    expect(JSON.stringify(executed[1])).toContain('DISPUTE_RESOLVED');
  });
});
