import { extractMoney, type MoneyMatch } from '../amount';
import type { TxKind } from '../types';

/**
 * Multilingual heuristics for notifications no template knows yet
 * (English, Dutch, French, Spanish, German).
 *
 * JS `\b` treats accented letters as non-word characters, so word lists end
 * with a negative lookahead instead. No lookbehind (Hermes support varies).
 */
const L = 'A-Za-zÀ-ÖØ-öø-ÿ';
const words = (list: string) => new RegExp(String.raw`(?:^|[^${L}])(?:${list})(?![${L}])`, 'i');

const SECURITY = words(
  'otp|one[- ]time|verification code|security code|verificatiecode|beveiligingscode|code de vérification|code de sécurité|código de verificación|código de seguridad|bestätigungscode|sicherheitscode|log ?in|logged in|inloggen|aangemeld|connexion|iniciar sesión|anmeldung|3-?d ?secure|confirm (?:the|your) (?:payment|purchase)|bevestig',
);
const CONFIRM_ASK = words('code|código|confirm|bevestig|bestätig|confirmer|confirma');

const KIND_WORDS: Array<[TxKind, RegExp]> = [
  ['declined', words('declined|refused|denied|not approved|insufficient|geweigerd|afgewezen|refusée?|rejetée?|rechazad[ao]|denegad[ao]|abgelehnt')],
  ['refund', words('refund(?:ed)?|terugbetaling|terugstorting|remboursement|remboursé|reembolso|devolución|devolucion|erstattung|rückerstattung')],
  ['withdrawal', words('atm|cash withdrawal|withdrawal|geldopname|opname|retrait|retirada|reintegro|abhebung|bargeld')],
  ['transfer_in', words('you received|received from|received|ontvangen|gestort|storting|reçu|crédité|recibid[oa]|has recibido|ingreso|abono|eingang|gutschrift|gutgeschrieben|credited|deposit(?:ed)?')],
  ['transfer_out', words('sent to|you sent|transfer to|overschrijving naar|overgeschreven naar|virement vers|virement à|virement émis|transferencia a|transferencia enviada|bizum enviado|überweisung an')],
  ['payment', words('payment|purchase|paid|spent|charged|debited|betaling|betaald|aankoop|uitgave|paiement|achat|payé|dépense|débité|compra|pago|pagado|cargo|zahlung|bezahlt|kartenzahlung|belastet')],
];

const BALANCE_BEFORE = /(?:saldo|solde|balance|kontostand|available|beschikbaar|disponible|verfügbar)[^\d€$£-]{0,20}$/i;

const STOP = String.raw`(?=\s+(?:met|with|avec|con|mit|on|op|le|el|am|via|using|for|voor|pour|por|was|is|has|ha|est|wurde|werd|of)(?![${L}])|[.,;!(\n]|\s+\d{1,2}[/.-]\d{1,2}|\s+[-–]\s|$)`;
/** An amount right after the preposition ("van € 19,99 van ZALANDO") is not the merchant: skip to the next one. */
const AMOUNT_NEXT = String.raw`[-−–+]?(?:€|\$|£|EUR|USD|GBP|CHF)|[-−–+]?\d[\d.,\s]*(?:[.,]\d{2}(?!\d)|\s?(?:EUR|USD|GBP|CHF|€|\$|£))`;
const prep = (p: string) => new RegExp(String.raw`(?:^|\s)(?:${p})\s+(?!${AMOUNT_NEXT})(.+?)${STOP}`, 'i');
/** Tried in order: strong place prepositions first, then counterparties of transfers. */
const MERCHANT_AFTER = [prep('at|bij|chez|en|bei|à|aux?'), prep('to|naar|aan|vers|para|an')];
/** For money in: the sender follows "from" ("Has recibido 15 € de ALEX"). */
const SENDER_AFTER = [prep('from|van|de|du|von|des')];
const MERCHANT_LABEL = /(?:merchant|handelaar|commerçant|comercio|händler|bénéficiaire|begunstigde|beneficiario)\s*[:=]\s*(.+?)(?=[.,;\n]|$)/i;

const GENERIC_TITLES = /^(?:payment|card payment|purchase|transaction|new transaction|betaling|kaartbetaling|aankoop|paiement|paiement par carte|achat|compra|pago|movimiento|zahlung|kartenzahlung|umsatz|alert|alerte|melding|notificación|benachrichtigung|spent|debit|credit|refund)(?![A-Za-zÀ-ÿ])/i;

const CARD = /(?:[•*x·.]{2,}\s?|ending (?:in|with)\s|eindigend op\s|terminant par\s|terminada en\s|endet (?:auf|mit)\s|(?:kaart|card|carte|tarjeta|karte)\s(?:nr\.?\s)?[•*x·]*\s?)(\d{4})(?!\d)/i;

export interface GenericResult {
  money?: MoneyMatch;
  balance?: MoneyMatch;
  kind: TxKind;
  merchant?: string;
  card?: string;
  confidence: number;
  reason?: string;
}

function pickMoney(text: string): { money?: MoneyMatch; balance?: MoneyMatch } {
  let money: MoneyMatch | undefined;
  let balance: MoneyMatch | undefined;
  for (const m of extractMoney(text)) {
    const before = text.slice(Math.max(0, m.index - 30), m.index);
    if (BALANCE_BEFORE.test(before)) balance ??= m;
    else money ??= m;
  }
  return { money, balance };
}

function cleanMerchant(s: string): string | undefined {
  const out = s
    .replace(/(?:[-−–]\s?)?(?:EUR|USD|GBP|CHF|€|\$|£)\s?[-−–]?\d[\d.,\s]*/gi, ' ')
    .replace(/[-−–]?\d[\d.,]*\s?(?:EUR|USD|GBP|CHF|€|\$|£)/gi, ' ')
    .replace(/[•*x·]{2,}\s?\d{4}/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s:'"“”-]+|[\s:'"“”.-]+$/g, '')
    .trim();
  return out.length >= 2 ? out : undefined;
}

/**
 * Banks usually print the merchant in capitals inside a normal sentence:
 * "… chez IKEA a été refusé". Cut where an all-caps name turns into lowercase words.
 * Names like "DU" or "DE" inside a capitalised name stay.
 */
function cutAtSentence(s: string): string {
  const tokens = s.split(' ');
  if (!/^[^a-zà-ÿ]*[A-ZÀ-Þ][^a-zà-ÿ]*$/.test(tokens[0] ?? '')) return s;
  const i = tokens.findIndex((t) => /[a-zà-ÿ]/.test(t));
  return i > 0 ? tokens.slice(0, i).join(' ') : s;
}

function findMerchant(part: string, incoming: boolean): string | undefined {
  const labelled = MERCHANT_LABEL.exec(part)?.[1];
  if (labelled) return cleanMerchant(cutAtSentence(labelled));
  for (const re of incoming ? [...SENDER_AFTER, ...MERCHANT_AFTER] : MERCHANT_AFTER) {
    const hit = cleanMerchant(cutAtSentence(re.exec(part)?.[1] ?? ''));
    if (hit) return hit;
  }
  return undefined;
}

export function parseGeneric(
  title: string | undefined,
  subtitle: string | undefined,
  body: string | undefined,
  app?: string,
): GenericResult {
  const text = [title, subtitle, body].filter(Boolean).join('\n');
  const { money, balance } = pickMoney(text);
  const security = SECURITY.test(text);

  if (!money) {
    return { kind: 'unknown', confidence: 0, reason: security ? 'security or login message' : 'no amount found' };
  }
  // "Confirm your payment of €20 with code 123456" is not a transaction yet.
  if (security && CONFIRM_ASK.test(text)) {
    return { kind: 'unknown', confidence: 0, reason: 'security or login message' };
  }

  const kind = KIND_WORDS.find(([, re]) => re.test(text))?.[0] ?? 'unknown';

  // Banks usually put the sentence in the body, so look there first.
  let merchant: string | undefined;
  for (const part of [body, subtitle, title]) {
    if (part && (merchant = findMerchant(part, kind === 'transfer_in' || kind === 'refund'))) break;
  }
  // A title is the merchant only when it isn't a label like "Bizum recibido" or "Paiement refusé".
  if (!merchant && title && !GENERIC_TITLES.test(title.trim()) && !KIND_WORDS.some(([, re]) => re.test(title))) {
    const t = cleanMerchant(title);
    if (t && (!app || t.toLowerCase() !== app.toLowerCase())) merchant = t;
  }

  const card = CARD.exec(text)?.[1];

  let confidence = money.hasCurrency ? 0.5 : 0.3;
  if (merchant) confidence += 0.2;
  if (kind !== 'unknown') confidence += 0.15;
  if (card) confidence += 0.05;
  // Incoming money often has no merchant; the kind word is strong evidence on its own.
  if (!merchant && (kind === 'transfer_in' || kind === 'refund')) confidence += 0.1;

  return { money, balance, kind, merchant, card, confidence: Math.min(confidence, 0.9) };
}
