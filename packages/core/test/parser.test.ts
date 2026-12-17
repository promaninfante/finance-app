import { describe, expect, it } from 'vitest';
import { extractMoney, parseAmount } from '../src/amount';
import { displayName, merchantKey, merchantKeys, normalizeMerchant } from '../src/merchant';
import { parseEvent, type BankTemplate } from '../src/parser';
import { FIXTURES } from './fixtures';

describe('parseAmount', () => {
  it.each([
    ['23,40', 23.4],
    ['1.234,56', 1234.56],
    ['1,234.56', 1234.56],
    ['1.500', 1500],
    ['23.40', 23.4],
    ['−12,00', -12],
    ['-7', -7],
    ['1 204,10', 1204.1],
    ['abc', null],
  ])('%s → %s', (raw, want) => {
    expect(parseAmount(raw)).toBe(want);
  });
});

describe('extractMoney', () => {
  it('finds currency before and after the number', () => {
    const m = extractMoney('Paid € 23,40, balance 1.204,10 EUR');
    expect(m.map((x) => [x.amount, x.currency])).toEqual([
      [23.4, 'EUR'],
      [1204.1, 'EUR'],
    ]);
  });
  it('does not read card digits as money', () => {
    expect(extractMoney('kaart ••1234')).toEqual([]);
  });
  it('falls back to decimals without a currency marker', () => {
    const [m] = extractMoney('Betaling 23,40 bij X');
    expect(m?.amount).toBe(23.4);
    expect(m?.hasCurrency).toBe(false);
  });
});

describe('merchant', () => {
  it('normalises like the Python pipeline', () => {
    expect(normalizeMerchant('COMPRA TARJETA MERCADONA 17/12 12:04 REF 123456789')).toBe('MERCADONA');
  });
  it('builds learning keys and display names', () => {
    expect(merchantKey('Delhaize Gent 4521')).toBe('DELHAIZE GENT');
    expect(merchantKeys('Carrefour Market Gent')).toEqual(['CARREFOUR MARKET GENT', 'CARREFOUR']);
    expect(merchantKeys('The Barn')).toEqual(['THE BARN', 'BARN']);
    expect(displayName('MERCADONA SL')).toBe('Mercadona');
  });
});

describe('parseEvent: synthetic notifications', () => {
  for (const f of FIXTURES) {
    it(f.name, () => {
      const r = parseEvent(f.event);
      expect(r.status, `${r.reason ?? ''} via ${r.via ?? ''}`).toBe(f.expect.status);
      if (f.expect.status !== 'parsed') return;
      const tx = r.tx!;
      expect(tx.amount).toBeCloseTo(f.expect.amount, 2);
      expect(tx.currency).toBe(f.expect.currency ?? 'EUR');
      if (f.expect.kind) expect(tx.kind).toBe(f.expect.kind);
      if (f.expect.merchant) expect(tx.merchant).toBe(f.expect.merchant);
      if (f.expect.card) expect(tx.card).toBe(f.expect.card);
      if (f.expect.balance !== undefined) expect(tx.balance).toBeCloseTo(f.expect.balance, 2);
    });
  }
});

describe('parseEvent: templates and Apple Pay', () => {
  const template: BankTemplate = {
    id: 'test.bank.nl.v1',
    apps: ['Bank A'],
    locale: 'nl-BE',
    kind: 'payment',
    version: 1,
    pattern: String.raw`Betaling van € ?(?<amount>[\d.]+,\d{2}) bij (?<merchant>.+?) met kaart ••(?<card>\d{4})`,
  };

  it('prefers a matching bank template', () => {
    const r = parseEvent(FIXTURES[0]!.event, { templates: [template] });
    expect(r.via).toBe('template:test.bank.nl.v1');
    expect(r.confidence).toBeGreaterThan(0.95);
    expect(r.tx).toMatchObject({ amount: -23.4, merchantKey: 'DELHAIZE GENT', card: '1234' });
  });

  it('ignores templates for other apps', () => {
    const r = parseEvent({ ...FIXTURES[0]!.event, app: 'Other Bank' }, { templates: [template] });
    expect(r.via).toBe('generic');
  });

  it('maps Apple Pay automation fields', () => {
    const r = parseEvent({
      id: 'ap1',
      source: 'applepay',
      receivedAt: '2026-12-17T12:04:10+01:00',
      merchant: 'DELHAIZE GENT',
      amount: '€23.40',
      card: 'Visa Debit 1234',
    });
    expect(r).toMatchObject({ status: 'parsed', via: 'applepay' });
    expect(r.tx).toMatchObject({ amount: -23.4, currency: 'EUR', card: '1234', merchant: 'Delhaize Gent' });
  });

  it('reads European amount strings from Shortcuts', () => {
    const r = parseEvent({ id: 'ap2', source: 'applepay', receivedAt: '2026-12-17T12:00:00Z', merchant: 'X', amount: '23,40 €' });
    expect(r.tx?.amount).toBe(-23.4);
  });
});
