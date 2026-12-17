/** Where a captured event came from on the phone. */
export type CaptureSource = 'notification' | 'applepay' | 'manual';

/**
 * One raw event as captured on the phone, before parsing.
 * Notification events carry title/subtitle/body; Apple Pay and manual events
 * carry merchant/amount/card fields directly.
 */
export interface CaptureEvent {
  id: string;
  source: CaptureSource;
  /** ISO 8601 timestamp of when the event was received on the device. */
  receivedAt: string;
  /** Bank app name or bundle id (notifications only). */
  app?: string;
  title?: string;
  subtitle?: string;
  body?: string;
  /** Apple Pay / manual fields. */
  merchant?: string;
  amount?: string;
  card?: string;
}

export type TxKind =
  | 'payment'
  | 'refund'
  | 'declined'
  | 'transfer_in'
  | 'transfer_out'
  | 'withdrawal'
  | 'unknown';

export interface ParsedTx {
  /** Signed amount: negative = money out, positive = money in. */
  amount: number;
  /** ISO 4217 code. */
  currency: string;
  kind: TxKind;
  /** Merchant text as found in the event. */
  merchantRaw?: string;
  /** Cleaned display name, e.g. "Delhaize Gent". */
  merchant?: string;
  /** Stable key used for learning, e.g. "DELHAIZE GENT". */
  merchantKey?: string;
  /** Last four digits of the card, when present. */
  card?: string;
  /** Balance after the transaction, when the notification mentions it. */
  balance?: number;
  occurredAt: string;
}

export interface ParseResult {
  status: 'parsed' | 'ignored' | 'failed';
  /** Why the event was ignored or failed, for the capture log. */
  reason?: string;
  tx?: ParsedTx;
  /** Which parser produced the result: "template:<id>", "generic", "applepay", "manual". */
  via?: string;
  /** 0–1. Templates ≈ 0.98, generic heuristics 0.3–0.9. */
  confidence: number;
}
