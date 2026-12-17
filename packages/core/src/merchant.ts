/**
 * Merchant normalisation. Mirrors src/ingest/normalize.py (statement pipeline)
 * and adds Dutch, French and German bank words. Change both together.
 */
const STRIP_PATTERNS: RegExp[] = [
  /\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/g, // dates DD/MM, DD/MM/YYYY
  /\b\d{1,2}:\d{2}(?::\d{2})?\b/g, // times HH:MM
  /\b\d{6,}\b/g, // long digit refs
  /\*[A-Z0-9]{4,}/g, // *REFCODE suffixes
  /\b(?:COMPRA|TARJETA|PAGO|RECIBO|TRANSFERENCIA|TRASPASO|CARGO|ABONO|COMISION|LIQUIDACION|MOVIMIENTO|REF|OFI|BIZUM|SEPA|CXC)\b/g,
  /\b(?:PURCHASE|PAYMENT|CARD|DEBIT|CREDIT|TRANSFER|DIRECT\s+DEBIT|STANDING\s+ORDER|POS|ATM|VISA|MASTERCARD)\b/g,
  /\b(?:BETALING|AANKOOP|KAART|BANCONTACT|MAESTRO|DOMICILIERING|OVERSCHRIJVING|PAIEMENT|ACHAT|CARTE|DOMICILIATION|VIREMENT|ZAHLUNG|KARTE|LASTSCHRIFT|UEBERWEISUNG|ÜBERWEISUNG)\b/g,
  /\b[A-Z]{1,3}\d{5,}\b/g, // short-prefix numeric refs (e.g. ES12345)
  /\b(?=[A-Z]*\d)[A-Z0-9]{8,}\b/g, // alphanumeric codes; must contain a digit (normalize.py lacks this and strips names like DELHAIZE)
  /(?:EUR|USD|GBP|€|\$|£)\s*\d+(?:[.,]\d{2})?/g, // leaked amounts
];

/** Strip transaction noise from a bank description and return UPPERCASE. Never throws. */
export function normalizeMerchant(description: string): string {
  let text = description.toUpperCase();
  for (const p of STRIP_PATTERNS) text = text.replace(p, ' ');
  text = text.replace(/\s+/g, ' ').trim();
  return text || description.toUpperCase().trim();
}

const LEGAL_SUFFIXES = new Set(['NV', 'BV', 'BVBA', 'SA', 'SL', 'SRL', 'SPRL', 'SAS', 'SARL', 'GMBH', 'AG', 'LTD', 'INC', 'LLC', 'CO']);
const STOPWORDS = new Set(['THE', 'LE', 'LA', 'LES', 'DE', 'HET', 'EL', 'LOS', 'LAS', 'DER', 'DIE', 'DAS', 'VAN', 'DU', 'DES']);

/**
 * Stable key for learning, e.g. "Delhaize Gent 4521" → "DELHAIZE GENT".
 * Drops punctuation, digit-only tokens and legal suffixes.
 */
export function merchantKey(raw: string): string {
  const tokens = normalizeMerchant(raw)
    .replace(/[^A-Z0-9À-ÖØ-Þ&\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t && !/^\d+$/.test(t) && !LEGAL_SUFFIXES.has(t));
  return tokens.join(' ');
}

/**
 * Keys from most to least specific: the full key, then the brand (first
 * meaningful token). "CARREFOUR MARKET GENT" → ["CARREFOUR MARKET GENT", "CARREFOUR"].
 */
export function merchantKeys(raw: string): string[] {
  const full = merchantKey(raw);
  if (!full) return [];
  const brand = full.split(' ').find((t) => t.length >= 3 && !STOPWORDS.has(t));
  return brand && brand !== full ? [full, brand] : [full];
}

/** Human display name: "DELHAIZE GENT 4521" → "Delhaize Gent". */
export function displayName(raw: string): string {
  const key = merchantKey(raw);
  if (!key) return raw.trim();
  return key
    .toLowerCase()
    .replace(/(^|[\s&-])([a-zà-öø-ÿ])/g, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
}

function trigrams(s: string): Set<string> {
  const t = `  ${merchantKey(s).toLowerCase()} `;
  const out = new Set<string>();
  for (let i = 0; i < t.length - 2; i++) out.add(t.slice(i, i + 3));
  return out;
}

/**
 * Share of `needle`'s trigrams found in `haystack` (0–1). Asymmetric on purpose:
 * a short notification merchant ("Delhaize") should match a long statement
 * description ("BANCONTACT AANKOOP DELHAIZE GENT 17-12 …").
 */
export function containment(needle: string, haystack: string): number {
  const a = trigrams(needle);
  const b = trigrams(haystack);
  if (a.size === 0) return 0;
  let hit = 0;
  for (const g of a) if (b.has(g)) hit++;
  return hit / a.size;
}
