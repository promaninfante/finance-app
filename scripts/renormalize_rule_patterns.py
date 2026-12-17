"""
One-off repair for merchant_rules.pattern after the normalize.py fix (Dec 2026).

Before the fix, normalize_merchant() stripped every 8+ letter word (MERCADONA,
CARREFOUR, …). When everything was stripped it fell back to the whole raw
description, so many learned patterns look like "COMPRA MERCADONA VALENCIA" or
include dates. Classification matches `pattern in normalize_merchant(description)`,
and those old patterns no longer match the fixed output.

This script re-runs the fixed normaliser over every saved pattern:
  - a changed pattern with no clash is updated (only with --apply),
  - a clash (two rules of one user ending on the same pattern) is only reported:
    it needs a human, because the rules may point to different categories.
Nothing is ever deleted.

Usage (from the repo root, Python 3.12):
    AWS_PROFILE=finance python3 scripts/renormalize_rule_patterns.py          # dry run
    AWS_PROFILE=finance python3 scripts/renormalize_rule_patterns.py --apply  # write
"""

import os
import sys
from collections import defaultdict

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from ingest.normalize import normalize_merchant  # noqa: E402


def plan_updates(rules: list[dict]) -> tuple[list[dict], list[dict]]:
    """Return (updates, clashes).

    updates: [{"id", "old", "new"}] safe to write.
    clashes: [{"user_id", "pattern", "rules": [rule, ...]}] for manual review.
    """
    target: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for r in rules:
        new = normalize_merchant(r["pattern"])
        target[(r["user_id"], new)].append({**r, "_new": new})

    updates: list[dict] = []
    clashes: list[dict] = []
    for (user_id, new), group in target.items():
        changed = [r for r in group if r["_new"] != r["pattern"]]
        if not changed:
            continue
        if len(group) > 1:
            clashes.append({
                "user_id": user_id,
                "pattern": new,
                "rules": [{k: v for k, v in r.items() if k != "_new"} for r in group],
            })
            continue
        r = changed[0]
        updates.append({"id": r["id"], "old": r["pattern"], "new": new})
    return updates, clashes


def main() -> None:
    apply = "--apply" in sys.argv[1:]

    from shared.ssm import load_secrets
    from shared.supabase_client import SupabaseClient

    secrets = load_secrets()
    db = SupabaseClient(secrets["supabase_url"], secrets["supabase_service_key"])
    rules = db.select_many("merchant_rules", order="user_id.asc")

    updates, clashes = plan_updates(rules)
    print(f"{len(rules)} rules · {len(updates)} to update · {len(clashes)} clashes\n")
    for u in updates:
        print(f"  {u['old']!r:55} → {u['new']!r}")
    for c in clashes:
        print(f"\n  CLASH for user {c['user_id']} on {c['pattern']!r} (left unchanged):")
        for r in c["rules"]:
            print(f"    rule {r['id']}  pattern={r['pattern']!r}  category={r['category_id']}  "
                  f"confirmed={r.get('user_confirmed')}  hits={r.get('hit_count')}")

    if not apply:
        print("\nDry run. Re-run with --apply to write the updates above.")
        return
    for u in updates:
        db.update("merchant_rules", {"id": u["id"]}, {"pattern": u["new"]})
    print(f"\nUpdated {len(updates)} rules.")


if __name__ == "__main__":
    main()
