import { cents } from './amount';
import { containment } from './merchant';
import type { CaptureSource } from './types';

const DAY = 86_400_000;

/** A transaction captured on the phone (notification, Apple Pay or manual). */
export interface PendingTx {
  id: string;
  amount: number;
  currency: string;
  /** ISO date or timestamp. */
  occurredAt: string;
  merchant?: string;
  card?: string;
  account?: string;
  source?: CaptureSource;
}

/** A booked line from a statement or a PSD2 bank feed. */
export interface BookedLine {
  id: string;
  amount: number;
  currency: string;
  /** Booking or value date, ISO. */
  date: string;
  description: string;
  card?: string;
  account?: string;
}

export interface MatchOptions {
  /** Max days between capture and booking. Default 3. */
  maxDays?: number;
  /** Allowed relative difference when currencies differ (FX). Default 0.02. */
  fxTolerance?: number;
  /** Min merchant containment when both sides have text. Default 0.6. */
  minMerchant?: number;
}

/**
 * 0 when the pair can't be the same transaction, else 0–1.
 * Hard rules: same sign; amount equal to the cent (or within the FX tolerance when
 * currencies differ); within maxDays; card/account not contradicting.
 */
export function matchScore(p: PendingTx, b: BookedLine, opts: MatchOptions = {}): number {
  const maxDays = opts.maxDays ?? 3;
  const fx = opts.fxTolerance ?? 0.02;
  const minMerchant = opts.minMerchant ?? 0.6;

  if (Math.sign(p.amount) !== Math.sign(b.amount)) return 0;

  let amountScore: number;
  if (p.currency === b.currency) {
    if (cents(p.amount) !== cents(b.amount)) return 0;
    amountScore = 1;
  } else {
    // Captured in foreign currency, booked in the account currency: amounts differ by the rate,
    // so only accept when the caller has already converted to similar magnitudes.
    const diff = Math.abs(Math.abs(p.amount) - Math.abs(b.amount)) / Math.abs(b.amount);
    if (diff > fx) return 0;
    amountScore = 0.7;
  }

  const days = Math.abs(Date.parse(b.date) - Date.parse(p.occurredAt.slice(0, 10))) / DAY;
  if (!(days <= maxDays)) return 0;
  const dateScore = 1 - days / (maxDays + 1);

  if (p.card && b.card && p.card !== b.card) return 0;
  if (p.account && b.account && p.account !== b.account) return 0;
  const idBonus = (p.card && p.card === b.card) || (p.account && p.account === b.account) ? 0.1 : 0;

  let merchantScore = 0.5; // unknown merchant: neutral
  if (p.merchant && b.description) {
    merchantScore = containment(p.merchant, b.description);
    if (merchantScore < minMerchant) return 0;
  }

  return Math.min(1, 0.4 * amountScore + 0.25 * dateScore + 0.35 * merchantScore + idBonus);
}

export interface ReconcileResult {
  matches: Array<{ pendingId: string; bookedId: string; score: number }>;
  /** Several booked lines fit about equally well: ask the user. */
  ambiguous: Array<{ pendingId: string; bookedIds: string[] }>;
  /** `stale` = older than staleDays with no booking: maybe declined or reversed. */
  unmatchedPending: Array<{ id: string; stale: boolean }>;
  /** Booked with no capture: add as new transactions and hint that this payment sent no push. */
  unmatchedBooked: string[];
}

export function reconcile(
  pending: PendingTx[],
  booked: BookedLine[],
  opts: MatchOptions & { now?: Date; staleDays?: number; tie?: number } = {},
): ReconcileResult {
  const now = (opts.now ?? new Date()).getTime();
  const staleDays = opts.staleDays ?? 7;
  const tie = opts.tie ?? 0.05;

  const cands = pending.map((p) => ({
    p,
    list: booked
      .map((b) => ({ b, s: matchScore(p, b, opts) }))
      .filter((x) => x.s > 0)
      .sort((x, y) => y.s - x.s),
  }));
  // Most certain pendings pick first.
  cands.sort((x, y) => (y.list[0]?.s ?? 0) - (x.list[0]?.s ?? 0));

  const used = new Set<string>();
  const result: ReconcileResult = { matches: [], ambiguous: [], unmatchedPending: [], unmatchedBooked: [] };
  const settled = new Set<string>();

  for (const { p, list } of cands) {
    const free = list.filter((x) => !used.has(x.b.id));
    const best = free[0];
    if (!best) continue;
    const rivals = free.filter((x) => best.s - x.s <= tie);
    if (rivals.length > 1) {
      result.ambiguous.push({ pendingId: p.id, bookedIds: rivals.map((x) => x.b.id) });
      settled.add(p.id);
      continue;
    }
    used.add(best.b.id);
    settled.add(p.id);
    result.matches.push({ pendingId: p.id, bookedId: best.b.id, score: Math.round(best.s * 100) / 100 });
  }

  for (const p of pending) {
    if (settled.has(p.id)) continue;
    result.unmatchedPending.push({ id: p.id, stale: now - Date.parse(p.occurredAt) > staleDays * DAY });
  }
  const held = new Set(result.ambiguous.flatMap((a) => a.bookedIds));
  result.unmatchedBooked = booked.filter((b) => !used.has(b.id) && !held.has(b.id)).map((b) => b.id);
  return result;
}

export interface DuplicateGroup {
  keep: string;
  drop: string[];
}

/**
 * Find the same purchase captured twice on the phone, e.g. an Apple Pay event and
 * the bank's push. Same amount and currency, different sources, within windowMs,
 * cards not contradicting. Keeps the notification (it has more fields).
 */
export function findDuplicates(txs: PendingTx[], windowMs = 2 * 60_000): DuplicateGroup[] {
  const rank = (t: PendingTx) => (t.source === 'notification' ? 0 : t.source === 'applepay' ? 1 : 2);
  const sorted = [...txs].sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt));
  const taken = new Set<string>();
  const groups: DuplicateGroup[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i]!;
    if (taken.has(a.id)) continue;
    const group = [a];
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j]!;
      if (Date.parse(b.occurredAt) - Date.parse(a.occurredAt) > windowMs) break;
      if (taken.has(b.id)) continue;
      if (group.some((g) => g.source === b.source)) continue;
      if (b.currency !== a.currency || cents(b.amount) !== cents(a.amount)) continue;
      if (a.card && b.card && a.card !== b.card) continue;
      group.push(b);
    }
    if (group.length > 1) {
      group.sort((x, y) => rank(x) - rank(y));
      group.forEach((g) => taken.add(g.id));
      groups.push({ keep: group[0]!.id, drop: group.slice(1).map((g) => g.id) });
    }
  }
  return groups;
}
