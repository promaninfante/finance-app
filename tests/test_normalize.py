"""Synthetic bank descriptions only; never real statement lines."""

import os
import sys

import pytest

ROOT = os.path.join(os.path.dirname(__file__), "..")
sys.path.insert(0, os.path.join(ROOT, "src"))
sys.path.insert(0, os.path.join(ROOT, "scripts"))

from ingest.normalize import normalize_merchant  # noqa: E402
from renormalize_rule_patterns import plan_updates  # noqa: E402


@pytest.mark.parametrize("description, expected", [
    ("COMPRA TARJETA MERCADONA 17/12 12:04", "MERCADONA"),
    ("COMPRA TARJETA 4B5X2K9QZ CARREFOUR EXPRESS", "CARREFOUR EXPRESS"),
    ("PAGO BIZUM A ALEXANDER GARCIA", "A ALEXANDER GARCIA"),
    ("RECIBO NETFLIX.COM REF 9876543210", "NETFLIX.COM"),
    ("TRANSFERENCIA SEPA ES7620770024003102575766 ALQUILER", "ALQUILER"),
    ("CARD PAYMENT STARBUCKS*AB12CD34", "STARBUCKS"),
    ("COMPRA FARMACIA LICENCIADA 12345678A", "FARMACIA LICENCIADA"),
    ("BETALING BANCONTACT DELHAIZE GENT 4521", "DELHAIZE GENT 4521"),
    ("PAIEMENT CARTE COLRUYT HALLE 03/12", "COLRUYT HALLE"),
])
def test_keeps_merchant_names(description, expected):
    assert normalize_merchant(description) == expected


def test_strips_codes_with_digits_but_not_long_words():
    assert normalize_merchant("SUPERMERCADO AB12CD34EF") == "SUPERMERCADO"


def test_falls_back_to_input_when_everything_strips():
    assert normalize_merchant("COMPRA 17/12") == "COMPRA 17/12"


def test_matches_typescript_port_on_shared_case():
    # Same case as packages/core/test/parser.test.ts ("normalises like the Python pipeline").
    assert normalize_merchant("COMPRA TARJETA MERCADONA 17/12 12:04 REF 123456789") == "MERCADONA"


def test_plan_updates_rewrites_old_patterns_and_reports_clashes():
    rules = [
        {"id": "1", "user_id": "u", "pattern": "COMPRA MERCADONA VALENCIA", "category_id": "g"},
        {"id": "2", "user_id": "u", "pattern": "NETFLIX.COM", "category_id": "s"},
        # Two old raw patterns that both become "STARBUCKS" for the same user: clash.
        {"id": "3", "user_id": "u", "pattern": "CARD PAYMENT STARBUCKS*AB12CD34", "category_id": "f"},
        {"id": "4", "user_id": "u", "pattern": "STARBUCKS", "category_id": "f"},
        # Same pattern for another user is independent.
        {"id": "5", "user_id": "v", "pattern": "COMPRA TARJETA MERCADONA 17/12 12:04", "category_id": "g"},
    ]
    updates, clashes = plan_updates(rules)
    assert sorted((u["id"], u["new"]) for u in updates) == [("1", "MERCADONA VALENCIA"), ("5", "MERCADONA")]
    assert len(clashes) == 1
    assert clashes[0]["pattern"] == "STARBUCKS"
    assert sorted(r["id"] for r in clashes[0]["rules"]) == ["3", "4"]
