import { extractMoney, parseAmount } from '../amount';
import { displayName, merchantKey } from '../merchant';
import type { CaptureEvent, ParseResult, ParsedTx, TxKind } from '../types';
import { parseGeneric } from './generic';
import { compileTemplates, templatesForApp, type BankTemplate, type CompiledTemplate } from './templates';

export * from './templates';
export { parseGeneric } from './generic';

const MONEY_IN: TxKind[] = ['refund', 'transfer_in'];

/** Money in is positive, everything else (including unknown) is spending. */
function signed(amount: number, kind: TxKind): number {
  const abs = Math.abs(amount);
  return MONEY_IN.includes(kind) ? abs : -abs;
}

function withMerchant(tx: Omit<ParsedTx, 'merchant' | 'merchantKey'>, raw: string | undefined): ParsedTx {
  if (!raw) return tx;
  return { ...tx, merchantRaw: raw, merchant: displayName(raw), merchantKey: merchantKey(raw) || undefined };
}

function parseFields(ev: CaptureEvent, via: 'applepay' | 'manual'): ParseResult {
  const money = ev.amount ? (extractMoney(ev.amount)[0] ?? null) : null;
  const value = money ? money.amount : ev.amount ? parseAmount(ev.amount) : null;
  if (value === null) return { status: 'failed', reason: 'no amount', via, confidence: 0 };
  const negative = money ? money.negative : value < 0;
  // A negative Apple Pay amount is a refund (money back on the card).
  const kind: TxKind = negative && via === 'applepay' ? 'refund' : 'payment';
  const card = ev.card ? (/(\d{4})\s*$/.exec(ev.card)?.[1] ?? undefined) : undefined;
  return {
    status: 'parsed',
    via,
    confidence: 0.95,
    tx: withMerchant(
      {
        amount: signed(value, kind),
        currency: money?.currency ?? 'EUR',
        kind,
        card,
        occurredAt: ev.receivedAt,
      },
      ev.merchant?.trim() || undefined,
    ),
  };
}

function parseWithTemplate(ev: CaptureEvent, t: CompiledTemplate, text: string): ParseResult | null {
  const m = t.regex.exec(text);
  const g = m?.groups;
  if (!g?.amount) return null;
  const value = parseAmount(g.amount);
  if (value === null) return null;
  const money = g.currency ? extractMoney(`${g.currency} 1`)[0] : undefined;
  const balance = g.balance ? (parseAmount(g.balance) ?? undefined) : undefined;
  return {
    status: 'parsed',
    via: `template:${t.id}`,
    confidence: 0.98,
    tx: withMerchant(
      {
        amount: signed(value, t.kind),
        currency: money?.currency ?? t.currency ?? 'EUR',
        kind: t.kind,
        card: g.card,
        balance,
        occurredAt: ev.receivedAt,
      },
      g.merchant?.trim(),
    ),
  };
}

export interface ParseOptions {
  templates?: BankTemplate[];
}

/**
 * Parse one captured event. Order for notifications:
 * 1. bank templates for that app, 2. generic heuristics.
 * (Steps 3–4 of the cascade, on-device model and cloud LLM, run in the app
 * when this returns `failed` or low confidence.)
 */
export function parseEvent(ev: CaptureEvent, opts: ParseOptions = {}): ParseResult {
  if (ev.source === 'applepay' || ev.source === 'manual') return parseFields(ev, ev.source);

  const text = [ev.title, ev.subtitle, ev.body].filter(Boolean).join('\n');
  if (!text.trim()) return { status: 'ignored', reason: 'empty notification', confidence: 0 };

  const compiled = compileTemplates(opts.templates ?? []);
  for (const t of templatesForApp(compiled, ev.app)) {
    const r = parseWithTemplate(ev, t, text);
    if (r) return r;
  }

  const g = parseGeneric(ev.title, ev.subtitle, ev.body, ev.app);
  if (!g.money) return { status: 'ignored', reason: g.reason, via: 'generic', confidence: 0 };
  if (g.confidence < 0.5) {
    return { status: 'failed', reason: 'low confidence', via: 'generic', confidence: g.confidence };
  }
  return {
    status: 'parsed',
    via: 'generic',
    confidence: g.confidence,
    tx: withMerchant(
      {
        amount: signed(g.money.amount, g.kind),
        currency: g.money.currency,
        kind: g.kind,
        card: g.card,
        balance: g.balance?.amount,
        occurredAt: ev.receivedAt,
      },
      g.merchant,
    ),
  };
}
