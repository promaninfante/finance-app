import { merchantKeys } from './merchant';

/**
 * Category learning. Layers, in priority order:
 *   1. confirmed rules (merchant + optional amount range / account)
 *   2. merchant memory: the user's own past choices, recent ones weigh more
 *   3. shared priors (merchant key → category, from opted-in users)
 *   4. keyword priors (built-in brand and word list)
 * The on-device / cloud model for unknown merchants lives in the app;
 * it gets `examples()` as few-shot context.
 */

/** One category decision the user made (or accepted). */
export interface Observation {
  merchant: string;
  category: string;
  /** Signed or absolute; only the absolute value is used. */
  amount: number;
  /** ISO timestamp. */
  at: string;
  account?: string;
}

export interface CategoryRule {
  id: string;
  /** Merchant key (see merchantKey) the rule applies to; also matches as a substring. */
  merchant: string;
  category: string;
  /** Absolute amount bounds: min inclusive, max exclusive. */
  minAmount?: number;
  maxAmount?: number;
  account?: string;
  /** Tentative rules (false) are only proposals and never apply. */
  confirmed: boolean;
}

export interface Candidate {
  category: string;
  score: number;
}

export type SuggestionSource = 'rule' | 'memory' | 'prior' | 'keyword' | 'none';

export interface Suggestion {
  /** Up to 3, best first: these are the buttons in the notification and inbox. */
  candidates: Candidate[];
  top?: string;
  source: SuggestionSource;
  confidence: number;
  /** File without asking the user. */
  autoConfirm: boolean;
  /** The user files this merchant under several categories: always ask. */
  mixed: boolean;
  /** Shown under the suggestion, e.g. "You filed Delhaize as Groceries 12 times". */
  reason: string;
}

export interface RuleProposal {
  merchant: string;
  rules: Array<Omit<CategoryRule, 'id' | 'confirmed'>>;
  description: string;
}

export interface CategorizerOptions {
  observations?: Observation[];
  rules?: CategoryRule[];
  /** Merchant key → category, from opted-in users. */
  priors?: Record<string, string>;
  /** Weight multiplier per newer observation for the same merchant. Default 0.85. */
  decay?: number;
  /** Share of weight the top category needs before auto-confirming. Default 0.9. */
  autoConfirmAt?: number;
  /** Observations needed before auto-confirming. Default 3. */
  minObservations?: number;
}

/** Brand and word hints for merchants the user has never categorised. Names match 004_seed.sql. */
const KEYWORDS: Array<[RegExp, string]> = [
  [/\b(?:DELHAIZE|COLRUYT|ALDI|LIDL|CARREFOUR|MERCADONA|ALBERT HEIJN|SPAR|OKAY|CORA|INTERMARCHE|JUMBO|EROSKI|CONSUM|EDEKA|REWE|SUPERMARK\w*|SUPERMERCADO)\b/, 'Groceries'],
  [/\b(?:NMBS|SNCB|STIB|MIVB|DE LIJN|RENFE|UBER|BOLT|SHELL|ESSO|Q8|TEXACO|REPSOL|CEPSA|PARKING|INTERPARKING|EASYPARK|CABIFY|METRO)\b/, 'Transport'],
  [/\b(?:RESTAURANT|RESTO|CAFE|BAR|BRASSERIE|PIZZ\w*|SUSHI|BURGER\w*|MCDONALD\w*|KFC|STARBUCKS|DELIVEROO|UBER EATS|TAKEAWAY|JUST EAT|GLOVO|BAKKERIJ|BOULANGERIE|PANADERIA|BAKERY)\b/, 'Food & Dining'],
  [/\b(?:APOTHEEK|PHARMACIE|FARMACIA|APOTHEKE|PHARMACY|TANDARTS|DENTIST\w*|HOSPITAL|ZIEKENHUIS|CLINIC\w*)\b/, 'Health'],
  [/\b(?:NETFLIX|SPOTIFY|DISNEY|ICLOUD|APPLE COM|YOUTUBE|HBO|CHATGPT|OPENAI|ANTHROPIC|PATREON)\b/, 'Subscriptions'],
  [/\b(?:PROXIMUS|TELENET|ORANGE|ENGIE|LUMINUS|FLUVIUS|VIVAQUA|ENDESA|IBERDROLA|MOVISTAR|VODAFONE|DIGI)\b/, 'Utilities'],
  [/\b(?:AMAZON|BOL COM|ZALANDO|IKEA|ACTION|HEMA|PRIMARK|ZARA|DECATHLON|MEDIA MARKT|MEDIAMARKT|COOLBLUE|FNAC|EL CORTE INGLES)\b/, 'Shopping'],
  [/\b(?:KINEPOLIS|CINEMA|UGC|TICKETMASTER|STEAM|PLAYSTATION|NINTENDO)\b/, 'Entertainment'],
  [/\b(?:BOOKING|AIRBNB|RYANAIR|VUELING|IBERIA|EASYJET|KLM|HOTEL|EUROSTAR)\b/, 'Travel'],
  [/\b(?:SALARIS|LOON|SALAIRE|NOMINA|GEHALT|SALARY|PAYROLL)\b/, 'Income'],
];

export class Categorizer {
  private obsByKey = new Map<string, Observation[]>();
  private rules: CategoryRule[];
  private priors: Record<string, string>;
  private decay: number;
  private autoConfirmAt: number;
  private minObservations: number;

  constructor(opts: CategorizerOptions = {}) {
    this.rules = opts.rules ?? [];
    this.priors = opts.priors ?? {};
    this.decay = opts.decay ?? 0.85;
    this.autoConfirmAt = opts.autoConfirmAt ?? 0.9;
    this.minObservations = opts.minObservations ?? 3;
    for (const o of [...(opts.observations ?? [])].sort((a, b) => a.at.localeCompare(b.at))) this.record(o);
  }

  /** Learn from one decision. Stored under the full merchant key and the brand key. */
  record(o: Observation): void {
    for (const key of merchantKeys(o.merchant)) {
      const list = this.obsByKey.get(key) ?? [];
      list.push(o);
      if (list.length > 200) list.shift();
      this.obsByKey.set(key, list);
    }
  }

  setRules(rules: CategoryRule[]): void {
    this.rules = rules;
  }

  suggest(input: { merchant?: string; amount?: number; account?: string }): Suggestion {
    const keys = input.merchant ? merchantKeys(input.merchant) : [];
    const abs = input.amount === undefined ? undefined : Math.abs(input.amount);

    // 1. Confirmed rules, most specific first.
    const rule = this.matchRule(keys, abs, input.account);
    if (rule) {
      return {
        candidates: [{ category: rule.category, score: 1 }],
        top: rule.category,
        source: 'rule',
        confidence: 0.99,
        autoConfirm: true,
        mixed: false,
        reason: `Your rule for ${rule.merchant}`,
      };
    }

    // 2. Merchant memory: full key if it has history, else the brand.
    for (const key of keys) {
      const obs = this.obsByKey.get(key);
      if (obs?.length) return this.fromMemory(obs, input.merchant ?? key);
    }

    // 3. Shared priors.
    for (const key of keys) {
      const cat = this.priors[key];
      if (cat) return this.weak(cat, 'prior', 0.55, `Most people file ${key} as ${cat}`);
    }

    // 4. Keywords.
    const full = keys[0];
    if (full) {
      const hit = KEYWORDS.find(([re]) => re.test(full));
      if (hit) return this.weak(hit[1], 'keyword', 0.4, `Looks like ${hit[1]}`);
    }

    return { candidates: [], source: 'none', confidence: 0, autoConfirm: false, mixed: false, reason: 'New merchant' };
  }

  /** The user's recent decisions, for few-shot prompting of a model on unknown merchants. */
  examples(limit = 20): Array<{ merchant: string; category: string }> {
    const seen = new Map<string, Observation>();
    for (const list of this.obsByKey.values()) {
      for (const o of list) seen.set(`${o.merchant}|${o.at}`, o);
    }
    return [...seen.values()]
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, limit)
      .map((o) => ({ merchant: o.merchant, category: o.category }));
  }

  /**
   * Propose amount-split rules where the user's choices for one merchant
   * separate cleanly by amount, e.g. "SHELL under €15 → Food & Dining, otherwise Transport".
   */
  proposeRules(): RuleProposal[] {
    const out: RuleProposal[] = [];
    for (const [key, obs] of this.obsByKey) {
      if (obs.length < 4) continue;
      if (this.rules.some((r) => r.merchant === key)) continue;
      const cats = new Set(obs.map((o) => o.category));
      if (cats.size !== 2) continue;
      const sorted = [...obs].sort((a, b) => Math.abs(a.amount) - Math.abs(b.amount));
      // Find the single cut where everything below is one category and everything above the other.
      for (let i = 1; i < sorted.length; i++) {
        const low = sorted.slice(0, i);
        const high = sorted.slice(i);
        const lowCat = low[0]!.category;
        const highCat = high[0]!.category;
        if (lowCat === highCat) continue;
        if (low.length < 2 || high.length < 2) continue;
        if (!low.every((o) => o.category === lowCat) || !high.every((o) => o.category === highCat)) continue;
        const cut = Math.round((Math.abs(low[low.length - 1]!.amount) + Math.abs(high[0]!.amount)) / 2);
        out.push({
          merchant: key,
          rules: [
            { merchant: key, category: lowCat, maxAmount: cut },
            { merchant: key, category: highCat, minAmount: cut },
          ],
          description: `${key} under €${cut} → ${lowCat}, otherwise ${highCat}`,
        });
        break;
      }
    }
    // Prefer brand-level proposals only when no full-key proposal covers the same data.
    return out.filter((p) => !out.some((q) => q !== p && q.merchant.startsWith(`${p.merchant} `)));
  }

  private matchRule(keys: string[], abs: number | undefined, account: string | undefined): CategoryRule | undefined {
    const full = keys[0];
    if (!full) return undefined;
    const specificity = (r: CategoryRule) =>
      (r.minAmount !== undefined || r.maxAmount !== undefined ? 100 : 0) + (r.account ? 50 : 0) + r.merchant.length;
    return this.rules
      .filter((r) => r.confirmed)
      .filter((r) => keys.includes(r.merchant) || full.includes(r.merchant.toUpperCase()))
      .filter((r) => !r.account || r.account === account)
      .filter((r) => {
        if (r.minAmount === undefined && r.maxAmount === undefined) return true;
        if (abs === undefined) return false;
        return (r.minAmount === undefined || abs >= r.minAmount) && (r.maxAmount === undefined || abs < r.maxAmount);
      })
      .sort((a, b) => specificity(b) - specificity(a))[0];
  }

  private fromMemory(obs: Observation[], merchant: string): Suggestion {
    const n = obs.length;
    const weights = new Map<string, number>();
    const counts = new Map<string, number>();
    obs.forEach((o, i) => {
      weights.set(o.category, (weights.get(o.category) ?? 0) + this.decay ** (n - 1 - i));
      counts.set(o.category, (counts.get(o.category) ?? 0) + 1);
    });
    const total = [...weights.values()].reduce((a, b) => a + b, 0);
    let candidates = [...weights.entries()]
      .map(([category, w]) => ({ category, score: w / total }))
      .sort((a, b) => b.score - a.score);

    // Two corrections in a row to the same new category: habits changed, follow them.
    const last = obs[n - 1]!.category;
    const switched = n >= 3 && obs[n - 2]!.category === last && candidates[0]!.category !== last;
    if (switched) {
      candidates = [
        { category: last, score: Math.max(0.6, candidates.find((c) => c.category === last)!.score) },
        ...candidates.filter((c) => c.category !== last),
      ];
    }

    const top = candidates[0]!;
    const consistency = top.score;
    const autoConfirm = !switched && n >= this.minObservations && consistency >= this.autoConfirmAt;
    const mixed = !switched && n >= 3 && consistency < 0.75;
    const name = merchant.trim();
    const reason = switched
      ? `You recently changed ${name} to ${top.category}`
      : mixed
        ? `Mixed for you: ${[...counts.entries()].sort((a, b) => b[1] - a[1]).map(([c, k]) => `${k}× ${c}`).join(', ')}`
        : `You filed ${name} as ${top.category} ${counts.get(top.category)} time${counts.get(top.category) === 1 ? '' : 's'}`;

    return {
      candidates: candidates.slice(0, 3),
      top: top.category,
      source: 'memory',
      confidence: switched ? 0.6 : Math.min(0.97, consistency * (n >= this.minObservations ? 1 : 0.8)),
      autoConfirm,
      mixed,
      reason,
    };
  }

  private weak(category: string, source: SuggestionSource, confidence: number, reason: string): Suggestion {
    return { candidates: [{ category, score: confidence }], top: category, source, confidence, autoConfirm: false, mixed: false, reason };
  }
}
