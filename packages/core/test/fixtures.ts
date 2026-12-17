import type { CaptureEvent } from '../src/types';

/**
 * SYNTHETIC notifications. Written by hand to resemble common bank wording in
 * five languages. They are NOT copies of any real bank's format. Real samples
 * from Phase 0 stay in corpus/ (gitignored) and never land here.
 */
export interface Fixture {
  name: string;
  event: CaptureEvent;
  expect:
    | { status: 'parsed'; amount: number; currency?: string; kind?: string; merchant?: string; card?: string; balance?: number }
    | { status: 'ignored' | 'failed' };
}

const at = '2026-12-17T12:04:00+01:00';
const n = (id: string, app: string, title: string, body: string): CaptureEvent => ({
  id,
  source: 'notification',
  receivedAt: at,
  app,
  title,
  body,
});

export const FIXTURES: Fixture[] = [
  {
    name: 'nl card payment',
    event: n('1', 'Bank A', 'Betaling', 'Betaling van € 23,40 bij DELHAIZE GENT 4521 met kaart ••1234.'),
    expect: { status: 'parsed', amount: -23.4, kind: 'payment', merchant: 'Delhaize Gent', card: '1234' },
  },
  {
    name: 'fr card payment with balance',
    event: n('2', 'Bank B', 'Paiement par carte', 'Paiement de 12,50 EUR chez BOULANGERIE DU MARCHE avec la carte se terminant par 9876. Nouveau solde : 1.204,10 EUR'),
    expect: { status: 'parsed', amount: -12.5, kind: 'payment', merchant: 'Boulangerie Du Marche', card: '9876', balance: 1204.1 },
  },
  {
    name: 'es card purchase',
    event: n('3', 'Bank C', 'Compra con tarjeta', 'Compra de 46,20 € en MERCADONA SL con tu tarjeta terminada en 4321'),
    expect: { status: 'parsed', amount: -46.2, kind: 'payment', merchant: 'Mercadona', card: '4321' },
  },
  {
    name: 'en neobank: merchant in title',
    event: n('4', 'Neobank', 'Starbucks', '💳 €4.80 spent'),
    expect: { status: 'parsed', amount: -4.8, kind: 'payment', merchant: 'Starbucks' },
  },
  {
    name: 'de payment',
    event: n('5', 'Bank D', 'Kartenzahlung', 'Zahlung über 59,99 EUR bei MEDIA MARKT KÖLN wurde belastet.'),
    expect: { status: 'parsed', amount: -59.99, kind: 'payment', merchant: 'Media Markt Köln' },
  },
  {
    name: 'en foreign currency',
    event: n('6', 'Neobank', 'Payment', 'You paid £18.00 at PRET A MANGER LONDON'),
    expect: { status: 'parsed', amount: -18, currency: 'GBP', kind: 'payment', merchant: 'Pret A Manger London' },
  },
  {
    name: 'es incoming bizum',
    event: n('7', 'Bank C', 'Bizum recibido', 'Has recibido 15,00 € de ALEX. Concepto: cena'),
    expect: { status: 'parsed', amount: 15, kind: 'transfer_in', merchant: 'Alex' },
  },
  {
    name: 'nl refund',
    event: n('8', 'Bank A', 'Terugbetaling', 'Terugbetaling van € 19,99 van ZALANDO op je rekening.'),
    expect: { status: 'parsed', amount: 19.99, kind: 'refund', merchant: 'Zalando' },
  },
  {
    name: 'fr declined',
    event: n('9', 'Bank B', 'Paiement refusé', 'Votre paiement de 120,00 EUR chez IKEA a été refusé.'),
    expect: { status: 'parsed', amount: -120, kind: 'declined', merchant: 'Ikea' },
  },
  {
    name: 'en atm withdrawal',
    event: n('10', 'Bank E', 'Cash withdrawal', 'ATM withdrawal of €50.00 with card ending in 1111'),
    expect: { status: 'parsed', amount: -50, kind: 'withdrawal', card: '1111' },
  },
  {
    name: 'en thousands separator',
    event: n('11', 'Bank E', 'Payment', 'Card payment of €1,249.00 at APPLE STORE'),
    expect: { status: 'parsed', amount: -1249, merchant: 'Apple Store' },
  },
  {
    name: 'nl login alert is ignored',
    event: n('12', 'Bank A', 'Nieuwe aanmelding', 'Je bent net aangemeld op een nieuw toestel.'),
    expect: { status: 'ignored' },
  },
  {
    name: 'en 3-D Secure request with amount is ignored',
    event: n('13', 'Bank E', 'Confirm your payment', 'Confirm your payment of €89.00 at ZALANDO. Code: 482913'),
    expect: { status: 'ignored' },
  },
  {
    name: 'marketing without amount is ignored',
    event: n('14', 'Bank A', 'Nieuw!', 'Ontdek onze nieuwe spaarrekening.'),
    expect: { status: 'ignored' },
  },
];
