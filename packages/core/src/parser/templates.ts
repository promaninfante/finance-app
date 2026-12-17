import type { TxKind } from '../types';

/**
 * A bank-specific pattern for one notification format. Deterministic and fast;
 * tried before the generic heuristics.
 *
 * `pattern` is a JavaScript regex with named groups:
 *   amount (required), currency, merchant, card, balance.
 * It runs against `title\nsubtitle\nbody` (empty parts skipped).
 */
export interface BankTemplate {
  id: string;
  /** Matched case-insensitively against the event's app name or bundle id (substring). */
  apps: string[];
  locale: string;
  kind: TxKind;
  pattern: string;
  flags?: string;
  /** Currency when the text has no marker. Default EUR. */
  currency?: string;
  /** Bumped whenever the pattern changes, so old parses can be re-run. */
  version: number;
}

export interface CompiledTemplate extends BankTemplate {
  regex: RegExp;
}

export function compileTemplates(templates: BankTemplate[]): CompiledTemplate[] {
  return templates.map((t) => ({ ...t, regex: new RegExp(t.pattern, t.flags ?? 'i') }));
}

export function templatesForApp(templates: CompiledTemplate[], app: string | undefined): CompiledTemplate[] {
  if (!app) return [];
  const a = app.toLowerCase();
  return templates.filter((t) => t.apps.some((x) => a.includes(x.toLowerCase())));
}

/**
 * Built-in templates. EMPTY ON PURPOSE until Phase 0 produces real samples:
 * no real bank's wording may be guessed here. Add one per verified format,
 * with its synthetic look-alike in test/fixtures.ts.
 */
export const BUILTIN_TEMPLATES: BankTemplate[] = [];
