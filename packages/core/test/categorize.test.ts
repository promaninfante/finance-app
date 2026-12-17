import { describe, expect, it } from 'vitest';
import { Categorizer, type Observation } from '../src/categorize';

let t = 0;
const obs = (merchant: string, category: string, amount = 20): Observation => ({
  merchant,
  category,
  amount,
  at: new Date(Date.UTC(2026, 0, 1) + t++ * 86_400_000).toISOString(),
});

describe('Categorizer', () => {
  it('starts from keyword priors for unknown merchants, without auto-confirming', () => {
    const s = new Categorizer().suggest({ merchant: 'APOTHEEK DE ROOS' });
    expect(s).toMatchObject({ top: 'Health', source: 'keyword', autoConfirm: false });
  });

  it('returns nothing for a merchant with no signal', () => {
    expect(new Categorizer().suggest({ merchant: 'ZQX TRADING' }).source).toBe('none');
  });

  it('learns from one correction, and auto-confirms after consistent use', () => {
    const c = new Categorizer();
    c.record(obs('Delhaize Gent', 'Groceries'));
    let s = c.suggest({ merchant: 'DELHAIZE GENT 4521' });
    expect(s).toMatchObject({ top: 'Groceries', source: 'memory', autoConfirm: false });

    c.record(obs('Delhaize Gent', 'Groceries'));
    c.record(obs('Delhaize Gent', 'Groceries'));
    s = c.suggest({ merchant: 'Delhaize Gent' });
    expect(s.autoConfirm).toBe(true);
    expect(s.reason).toBe('You filed Delhaize Gent as Groceries 3 times');
  });

  it('falls back to the brand for another branch', () => {
    const c = new Categorizer({ observations: [obs('Delhaize Gent', 'Groceries')] });
    expect(c.suggest({ merchant: 'DELHAIZE BRUSSEL' }).top).toBe('Groceries');
  });

  it('flags mixed merchants and always asks, with both options as buttons', () => {
    const c = new Categorizer();
    for (const cat of ['Groceries', 'Shopping', 'Groceries', 'Shopping', 'Groceries', 'Shopping']) {
      c.record(obs('Carrefour Market', cat));
    }
    const s = c.suggest({ merchant: 'Carrefour Market' });
    expect(s.mixed).toBe(true);
    expect(s.autoConfirm).toBe(false);
    expect(s.candidates.map((x) => x.category).sort()).toEqual(['Groceries', 'Shopping']);
    expect(s.reason).toMatch(/^Mixed for you: 3× /);
  });

  it('follows two corrections in a row to a new category', () => {
    const c = new Categorizer();
    for (let i = 0; i < 8; i++) c.record(obs('Gym Plus', 'Entertainment'));
    c.record(obs('Gym Plus', 'Health'));
    c.record(obs('Gym Plus', 'Health'));
    const s = c.suggest({ merchant: 'Gym Plus' });
    expect(s.top).toBe('Health');
    expect(s.autoConfirm).toBe(false);
    expect(s.reason).toContain('recently changed');
  });

  it('applies confirmed rules first, preferring amount-specific ones', () => {
    const c = new Categorizer({
      observations: [obs('Shell Gent', 'Transport')],
      rules: [
        { id: 'r1', merchant: 'SHELL', category: 'Transport', confirmed: true },
        { id: 'r2', merchant: 'SHELL', category: 'Food & Dining', maxAmount: 15, confirmed: true },
        { id: 'r3', merchant: 'SHELL', category: 'Other', confirmed: false },
      ],
    });
    expect(c.suggest({ merchant: 'SHELL GENT', amount: -6.5 }).top).toBe('Food & Dining');
    expect(c.suggest({ merchant: 'SHELL GENT', amount: -60 })).toMatchObject({ top: 'Transport', source: 'rule' });
  });

  it('proposes an amount-split rule when choices separate by amount', () => {
    const c = new Categorizer();
    c.record(obs('Shell Gent', 'Food & Dining', -4.5));
    c.record(obs('Shell Gent', 'Transport', -62));
    c.record(obs('Shell Gent', 'Food & Dining', -7.2));
    c.record(obs('Shell Gent', 'Transport', -55));
    const [p, ...rest] = c.proposeRules();
    expect(rest).toEqual([]);
    expect(p?.merchant).toBe('SHELL GENT');
    expect(p?.description).toBe('SHELL GENT under €31 → Food & Dining, otherwise Transport');
  });

  it('uses shared priors before keywords', () => {
    const c = new Categorizer({ priors: { 'CAFE NOIR': 'Entertainment' } });
    expect(c.suggest({ merchant: 'Cafe Noir' })).toMatchObject({ top: 'Entertainment', source: 'prior' });
  });

  it('exposes recent decisions as few-shot examples', () => {
    const c = new Categorizer();
    c.record(obs('A Shop', 'Shopping'));
    c.record(obs('B Bar', 'Food & Dining'));
    expect(c.examples(1)).toEqual([{ merchant: 'B Bar', category: 'Food & Dining' }]);
  });
});
