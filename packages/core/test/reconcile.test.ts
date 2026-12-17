import { describe, expect, it } from 'vitest';
import { findDuplicates, matchScore, reconcile, type BookedLine, type PendingTx } from '../src/reconcile';

const p = (id: string, amount: number, occurredAt: string, extra: Partial<PendingTx> = {}): PendingTx => ({
  id,
  amount,
  currency: 'EUR',
  occurredAt,
  ...extra,
});
const b = (id: string, amount: number, date: string, description: string, extra: Partial<BookedLine> = {}): BookedLine => ({
  id,
  amount,
  currency: 'EUR',
  date,
  description,
  ...extra,
});

describe('matchScore', () => {
  const pend = p('p1', -23.4, '2026-12-17T12:04:00+01:00', { merchant: 'Delhaize Gent' });
  it('matches a statement line with a long description', () => {
    expect(matchScore(pend, b('b1', -23.4, '2026-12-18', 'BANCONTACT AANKOOP DELHAIZE GENT 17-12 12:04'))).toBeGreaterThan(0.8);
  });
  it('rejects a different amount, sign, merchant or a booking too late', () => {
    expect(matchScore(pend, b('b', -23.41, '2026-12-17', 'DELHAIZE GENT'))).toBe(0);
    expect(matchScore(pend, b('b', 23.4, '2026-12-17', 'DELHAIZE GENT'))).toBe(0);
    expect(matchScore(pend, b('b', -23.4, '2026-12-17', 'COLRUYT LAAGSTE PRIJZEN'))).toBe(0);
    expect(matchScore(pend, b('b', -23.4, '2026-12-22', 'DELHAIZE GENT'))).toBe(0);
  });
  it('rejects contradicting cards', () => {
    expect(matchScore({ ...pend, card: '1234' }, b('b', -23.4, '2026-12-17', 'DELHAIZE GENT', { card: '9999' }))).toBe(0);
  });
});

describe('reconcile', () => {
  const now = new Date('2026-12-30T10:00:00Z');

  it('matches, leaves stale captures and new bookings apart', () => {
    const r = reconcile(
      [
        p('p1', -23.4, '2026-12-17T12:04:00+01:00', { merchant: 'Delhaize Gent' }),
        p('p2', -12, '2026-12-18T09:00:00+01:00', { merchant: 'NMBS' }),
        p('p3', -99, '2026-12-28T09:00:00+01:00', { merchant: 'Zalando' }),
      ],
      [
        b('b1', -23.4, '2026-12-18', 'BANCONTACT AANKOOP DELHAIZE GENT'),
        b('b2', -61, '2026-12-28', 'DOMICILIERING ETHIAS AUTO'),
      ],
      { now },
    );
    expect(r.matches).toEqual([{ pendingId: 'p1', bookedId: 'b1', score: expect.any(Number) }]);
    expect(r.unmatchedPending).toEqual([
      { id: 'p2', stale: true },
      { id: 'p3', stale: false },
    ]);
    expect(r.unmatchedBooked).toEqual(['b2']);
  });

  it('asks when two bookings fit equally well', () => {
    const r = reconcile(
      [p('p1', -2.5, '2026-12-17T08:00:00+01:00')],
      [b('b1', -2.5, '2026-12-17', 'COFFEE BAR'), b('b2', -2.5, '2026-12-17', 'COFFEE BAR')],
      { now },
    );
    expect(r.ambiguous).toEqual([{ pendingId: 'p1', bookedIds: ['b1', 'b2'] }]);
    expect(r.matches).toEqual([]);
    expect(r.unmatchedBooked).toEqual([]);
  });

  it('pairs two identical purchases on different days one-to-one', () => {
    const r = reconcile(
      [p('p1', -3, '2026-12-10T08:00:00Z', { merchant: 'Bakery' }), p('p2', -3, '2026-12-20T08:00:00Z', { merchant: 'Bakery' })],
      [b('b1', -3, '2026-12-10', 'BAKERY'), b('b2', -3, '2026-12-21', 'BAKERY')],
      { now },
    );
    expect(r.matches.map((m) => [m.pendingId, m.bookedId]).sort()).toEqual([
      ['p1', 'b1'],
      ['p2', 'b2'],
    ]);
  });
});

describe('findDuplicates', () => {
  it('merges an Apple Pay event with the bank push for the same purchase', () => {
    const groups = findDuplicates([
      p('ap', -23.4, '2026-12-17T12:04:05+01:00', { source: 'applepay' }),
      p('n', -23.4, '2026-12-17T12:04:40+01:00', { source: 'notification', card: '1234' }),
      p('n2', -23.4, '2026-12-17T15:00:00+01:00', { source: 'notification' }),
    ]);
    expect(groups).toEqual([{ keep: 'n', drop: ['ap'] }]);
  });

  it('keeps two pushes from the same source apart (two real purchases)', () => {
    expect(
      findDuplicates([
        p('a', -2, '2026-12-17T12:00:00Z', { source: 'notification' }),
        p('b', -2, '2026-12-17T12:00:30Z', { source: 'notification' }),
      ]),
    ).toEqual([]);
  });
});
