# Finance app — working notes for Claude

Personal finance app. Two layers share one Supabase backend:

1. **Statement pipeline (existing, Python).** Bank PDF → AWS Lambda (SAM, eu-west-1) → Bedrock extraction and classification → Supabase → review PWA (`pwa/`). See `README.md` for milestones A–M.
2. **Capture layer (new, TypeScript).** Logs spending in real time from the bank's push notifications and Apple Pay events on the phone, then reconciles those *pending* entries against *booked* statement lines from layer 1. Product proposal (market research, features, pricing, screens, architecture): https://claude.ai/artifact/Ci8nYfGP63C45BTRUe5Nom (working name "Muntje").

## Layout

```
packages/core/   Shared engine, no runtime deps: amount parsing, notification parser
                 (bank templates → generic heuristics), merchant normalisation,
                 categorizer that learns from corrections, duplicate merge, reconciliation.
apps/mobile/     Expo (React Native) iPhone app. Phase 0 = capture spike.
  app-intents/   Swift App Intents ("Log bank notification", "Log Apple Pay payment"),
                 compiled into the app target by expo-app-intents (inline modules).
src/             Python Lambdas (statement ingest, crons, Telegram bot)
supabase/        SQL migrations (shared schema)
pwa/             React review PWA (separate npm project, not in the workspace)
```

npm workspaces cover `packages/*` and `apps/*` only. `pwa/` keeps its own lockfile.

## Commands

Node: the core runs on Node 20+, but Expo SDK 58 / React Native 0.88 need **Node ≥ 22.13** (`nvm use 22`).

```bash
npm install                          # from repo root (workspaces)
npm test -w @finance/core            # vitest
npm run typecheck -w @finance/core
npm run typecheck -w mobile
python3 -m pytest tests/              # Python 3.12 + requirements-dev.txt
cd apps/mobile && npx expo prebuild --platform ios --no-install   # regenerate ios/ (gitignored)
cd apps/mobile && npx expo export --platform web --output-dir dist  # web preview (storage in memory, no intents)
```

Capture flow on iPhone: Shortcuts automation → App Intent in `app-intents/CaptureIntents.swift` → `AppIntentDispatcher` queue (expo-app-intents, UserDefaults, max 100) → `src/useCapture.ts` drains it into `capture-inbox.jsonl` (expo-file-system) on launch.

Building for a real iPhone needs full Xcode (not just Command Line Tools) and a signing team.

## Conventions

- Amounts: **negative = money out**, positive = money in (matches `transactions.amount`). Currency is ISO 4217, default EUR.
- Category names must match the 13 system categories in `supabase/migrations/004_seed.sql`.
- Merchant normalisation in `packages/core/src/merchant.ts` mirrors `src/ingest/normalize.py`. Change both together. A long token counts as a reference code only if it contains a digit, so names like MERCADONA or CARREFOUR survive. Patterns saved before that fix (Dec 2026) can be rewritten with `scripts/renormalize_rule_patterns.py` (dry run by default).
- Learning follows the existing loop: tentative rules (`user_confirmed = false`) are proposed, and the user confirms them. `original_category_id` keeps the suggestion so corrections can be learned.
- Status of a captured transaction: `pending` (from a notification or Apple Pay) → `confirmed` (user accepted the category) → `booked` (matched to a statement or bank-feed line).

## Privacy rules (hard)

- Raw notification text stays on the phone. Only structured fields (amount, currency, merchant, card last 4, time) may be synced.
- Test fixtures are **synthetic**. Never commit real notifications or statements. Corpus exports from the phone go in `corpus/`, which is gitignored.
- Notification capture filters by bank app before reading any text. Never store notifications from other apps.

## Phase status

- Phase 0 (capture spike, iPhone): in progress. Goal: two weeks of real bank notifications and Apple Pay events → measure coverage, delay, wording variants → write real bank templates.
- Bank templates in `packages/core/src/parser/templates.ts` are placeholders until real samples exist. Don't invent formats for real banks.
- **Pending (since 2026-12-17):** the `normalize.py` fix is not deployed; there are no working AWS credentials on this machine. On the next `sam deploy`, run `scripts/renormalize_rule_patterns.py` right after it: dry run first, check the clashes, then `--apply`. Until then, saved rules keep matching the old live normaliser.
