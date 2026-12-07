"""Regression tests for PostgREST's empty success responses."""
import httpx
import pytest

from app.vision_db import DbBudget, DbClient


def client(handler):
    return DbClient("https://example.test", "test-publishable", "test-token",
                    client=httpx.Client(transport=httpx.MockTransport(handler)))


def test_void_rpc_204():
    db = client(lambda request: httpx.Response(204))
    assert db.rpc("settle_vision_budget_signed", {}) is None


def test_json_rpc_still_parsed():
    db = client(lambda request: httpx.Response(200, json={"value": 1}))
    assert db.rpc("example", {}) == {"value": 1}


def test_rpc_error_still_raised():
    db = client(lambda request: httpx.Response(403, json={"message": "denied"}))
    with pytest.raises(httpx.HTTPStatusError):
        db.rpc("example", {})


def test_settlement_204_does_not_log_false_failure(caplog):
    db = client(lambda request: httpx.Response(204))
    budget = DbBudget(db, "test-org", "test-secret")
    budget.reservation = "00000000-0000-4000-8000-000000000001"
    budget.settle(1000, 100)
    assert "vision budget settle failed" not in caplog.text
