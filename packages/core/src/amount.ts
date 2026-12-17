const SYMBOLS: Record<string, string> = {
  '€': 'EUR',
  '$': 'USD',
  '£': 'GBP',
  'zł': 'PLN',
  'Kč': 'CZK',
  'kr': 'SEK',
};

const CODES = ['EUR', 'USD', 'GBP', 'CHF', 'PLN', 'SEK', 'NOK', 'DKK', 'CZK', 'HUF', 'RON', 'MAD', 'TRY', 'JPY'];

export function currencyFromMarker(marker: string): string {
  const m = marker.trim();
  const upper = m.toUpperCase();
  if (CODES.includes(upper)) return upper;
  return SYMBOLS[m] ?? 'EUR';
}

/**
 * Parse a number written in European or English style into a JS number.
 * "23,40" → 23.4, "1.234,56" → 1234.56, "1,234.56" → 1234.56, "−12,00" → -12.
 * A lone "." followed by exactly three digits ("1.500") is read as a thousands
 * separator, because the app targets euro-area banks.
 * Returns null when the text holds no number.
 */
export function parseAmount(raw: string): number | null {
  let s = raw.replace(/[\s  ']/g, '');
  let negative = false;
  if (/^[-−–]/.test(s)) {
    negative = true;
    s = s.slice(1);
  } else if (/^\+/.test(s)) {
    s = s.slice(1);
  }
  s = s.replace(/[^\d.,]/g, '');
  if (!/\d/.test(s)) return null;

  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  let normalized: string;
  if (lastDot >= 0 && lastComma >= 0) {
    // Both present: the later one is the decimal separator.
    const decimal = lastDot > lastComma ? '.' : ',';
    const thousands = decimal === '.' ? ',' : '.';
    normalized = s.split(thousands).join('').replace(decimal, '.');
  } else if (lastComma >= 0) {
    normalized = /,\d{1,2}$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (lastDot >= 0) {
    const parts = s.split('.');
    const isThousands = parts.length > 2 || /^\d{1,3}\.\d{3}$/.test(s);
    normalized = isThousands ? parts.join('') : s;
  } else {
    normalized = s;
  }
  const n = Number(normalized);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

export interface MoneyMatch {
  /** Absolute value. */
  amount: number;
  currency: string;
  /** True when the text had an explicit minus sign. */
  negative: boolean;
  /** Character offset of the match in the text. */
  index: number;
  raw: string;
  /** False when no currency marker was found and the amount was inferred from decimals. */
  hasCurrency: boolean;
}

const NUM = String.raw`[-−–+]?\s?\d{1,3}(?:[.,\s  ']\d{3})*(?:[.,]\d{1,2})?|[-−–+]?\d+(?:[.,]\d{1,2})?`;
const MARK = String.raw`EUR|USD|GBP|CHF|PLN|SEK|NOK|DKK|CZK|HUF|RON|MAD|TRY|JPY|€|\$|£|zł|Kč`;
const BEFORE = new RegExp(String.raw`([-−–]\s?)?(${MARK})\s?(${NUM})`, 'gu');
const AFTER = new RegExp(String.raw`(${NUM})\s?(${MARK})(?![A-Za-z])`, 'gu');
// No lookbehind: Hermes (React Native) support for it is not guaranteed.
const BARE = /(^|[^\d.,])([-−–]?\d{1,3}(?:[.\s]\d{3})*,\d{2}|[-−–]?\d+\.\d{2})(?!\d)/gu;

/** Find every money amount in a piece of text, in order of appearance. */
export function extractMoney(text: string): MoneyMatch[] {
  const found: MoneyMatch[] = [];
  const taken: Array<[number, number]> = [];
  const overlaps = (start: number, end: number) => taken.some(([a, b]) => start < b && end > a);

  const push = (m: RegExpExecArray, numText: string, marker: string | null, signPrefix: boolean, skip = 0) => {
    const start = m.index + skip;
    const end = m.index + m[0].length;
    if (overlaps(start, end)) return;
    const value = parseAmount(numText);
    if (value === null) return;
    taken.push([start, end]);
    found.push({
      amount: Math.abs(value),
      currency: marker ? currencyFromMarker(marker) : 'EUR',
      negative: signPrefix || value < 0,
      index: start,
      raw: m[0].slice(skip).trim(),
      hasCurrency: marker !== null,
    });
  };

  for (const m of text.matchAll(BEFORE)) push(m, m[3] ?? '', m[2] ?? null, Boolean(m[1]));
  for (const m of text.matchAll(AFTER)) push(m, m[1] ?? '', m[2] ?? null, false);
  if (found.length === 0) {
    for (const m of text.matchAll(BARE)) push(m, m[2] ?? '', null, false, (m[1] ?? '').length);
  }
  return found.sort((a, b) => a.index - b.index);
}

/** Round to cents, avoiding binary float noise. */
export function cents(n: number): number {
  return Math.round(n * 100);
}
