"""Vision pilot: server-authenticated DB budget/cases and signed provenance. ALL mocked."""

from __future__ import annotations

import json
import uuid

import httpx
import pytest

from app import main
from app.security import sign
from app.vision import MockProvider, TokenBudget

from .conftest import jpeg_bytes
from .test_api import SECRET, make_client, settings_for  # noqa: F401
from .test_vision import GOOD

ORG = str(uuid.uuid4())


@pytest.fixture(autouse=True)
def _reset():
    yield
    main.app.dependency_overrides.clear()


class FakeDb:
    """Stands in for PostgREST. Records calls; behaviour is per-test."""

    RID = str(uuid.uuid4())

    def __init__(self, reserve=True, cases=None, status=200):
        self.reserve, self.cases, self.status, self.calls = reserve, cases or [], status, []

    def __call__(self, req: httpx.Request) -> httpx.Response:
        name = req.url.path.rsplit("/", 1)[-1]
        body = json.loads(req.content)
        self.calls.append((name, body, req.headers.get("authorization"), req.headers.get("apikey")))
        if self.status != 200:
            return httpx.Response(self.status, json={"message": "denied"})
        if name == "reserve_vision_budget":
            return httpx.Response(200, json=self.RID if self.reserve else None)
        if name == "vision_similar_cases":
            return httpx.Response(200, json=self.cases)
        if name == "settle_vision_budget_signed":
            return httpx.Response(204)  # PostgREST: void function -> 204 No Content, empty body
        return httpx.Response(200, json=None)


def setup(model, provider, db):
    s = settings_for(model, require_auth=False, vision_budget_tokens=0)
    c = make_client(s)
    main.state.vision_provider = provider
    main.state.vision_budget = TokenBudget(0)  # in-process budget is irrelevant in DB mode
    main.state.vision_http = httpx.Client(transport=httpx.MockTransport(db))
    return c


def post(c, **form):
    return c.post("/v1/vision/analyze", files={"image": ("r.jpg", jpeg_bytes(), "image/jpeg")},
                  data=form, headers={"Authorization": "Bearer user-token"})


def test_db_budget_reserved_then_settled_with_callers_own_token(fixture_model):
    db, p = FakeDb(), MockProvider(text=GOOD)
    r = post(setup(fixture_model, p, db), org_id=ORG).json()
    assert r["status"] == "ok" and p.calls == 1
    names = [c[0] for c in db.calls]
    assert names.index("reserve_vision_budget") < names.index("settle_vision_budget_signed")
    assert all(c[2] == "Bearer user-token" and c[3] == "pk" for c in db.calls)  # caller JWT, no service key
    settle = next(c for c in db.calls if c[0] == "settle_vision_budget_signed")[1]
    assert settle["p_actual"] == 150 and settle["p_reservation"] == FakeDb.RID
    # Only the service can produce this; the DB verifies it (enterprise_tests V18).
    assert settle["p_signature"] == sign(f"vision-settle|{FakeDb.RID}|150", SECRET)


def test_db_budget_refusal_fails_closed(fixture_model):
    db, p = FakeDb(reserve=False), MockProvider(text=GOOD)
    r = post(setup(fixture_model, p, db), org_id=ORG).json()
    assert r["status"] == "manual_fallback" and r["reason"] == "budget_exhausted_or_disabled" and p.calls == 0


@pytest.mark.parametrize("status", [401, 403, 500])
def test_db_error_or_cross_tenant_denial_fails_closed(fixture_model, status):
    db, p = FakeDb(status=status), MockProvider(text=GOOD)
    r = post(setup(fixture_model, p, db), org_id=ORG).json()
    assert r["status"] == "manual_fallback" and p.calls == 0


def test_cases_come_from_db_and_client_cases_are_ignored(fixture_model):
    seen = {}

    class Spy(MockProvider):
        def analyze(self, b, t):
            seen["t"] = t
            return super().analyze(b, t)

    db = FakeDb(cases=[{"damage_type": "crack", "severity": "low", "reviewer_note": "db-case"}])
    post(setup(fixture_model, Spy(text=GOOD), db), org_id=ORG,
         similar_cases=json.dumps([{"damage_type": "pothole", "reviewer_note": "forged-by-client"}]))
    assert "db-case" in seen["t"] and "forged-by-client" not in seen["t"]
    assert next(c for c in db.calls if c[0] == "vision_similar_cases")[1]["p_org"] == ORG


def test_result_is_signed_and_bound_to_user_org_and_client(fixture_model):
    cid = str(uuid.uuid4())
    r = post(setup(fixture_model, MockProvider(text=GOOD), FakeDb()), org_id=ORG, client_id=cid).json()
    assert r["signature"] == sign(r["payload"], SECRET)
    p = json.loads(r["payload"])
    assert p["kind"] == "vision" and p["org_id"] == ORG and p["client_id"] == cid and p["status"] == "ok"
    assert p["output"]["damage_type"] == "pothole" and p["user_id"]
    assert set(p["output"]) == {"damage_type", "severity", "description", "suggested_review_priority", "uncertainty"}


def test_deduplicated_replay_is_resigned_for_the_new_client_id(fixture_model):
    p, db = MockProvider(text=GOOD), FakeDb()
    c = setup(fixture_model, p, db)
    a = post(c, org_id=ORG, client_id=str(uuid.uuid4())).json()
    b = post(c, org_id=ORG, client_id=str(uuid.uuid4())).json()
    assert p.calls == 1 and b["deduplicated"] is True
    assert json.loads(a["payload"])["client_id"] != json.loads(b["payload"])["client_id"]
    assert b["signature"] == sign(b["payload"], SECRET)


def test_no_signature_without_client_id(fixture_model):
    r = post(setup(fixture_model, MockProvider(text=GOOD), FakeDb()), org_id=ORG).json()
    assert "signature" not in r


def test_db_budget_without_signing_secret_refuses_before_any_paid_call(fixture_model):
    db, p = FakeDb(), MockProvider(text=GOOD)
    c = setup(fixture_model, p, db)
    s = settings_for(fixture_model, require_auth=False, vision_budget_tokens=0, signing_secret="")
    main.app.dependency_overrides[main.get_settings] = lambda: s
    r = post(c, org_id=ORG).json()
    assert r["status"] == "manual_fallback" and r["reason"] == "budget_exhausted_or_disabled"
    assert p.calls == 0 and not any(c[0] == "reserve_vision_budget" for c in db.calls)


def test_cached_result_is_not_served_after_membership_is_revoked(fixture_model):
    db, p = FakeDb(), MockProvider(text=GOOD)
    c = setup(fixture_model, p, db)
    first = post(c, org_id=ORG).json()
    assert first["status"] == "ok" and p.calls == 1
    db.reserve = False  # caller removed from the org (or pilot disabled): reserve is refused
    again = post(c, org_id=ORG).json()
    assert again["status"] == "manual_fallback" and again["reason"] == "budget_exhausted_or_disabled"
    assert again["output"] is None and p.calls == 1  # no paid call, no cached output leaked


def test_cached_result_for_a_member_costs_nothing(fixture_model):
    db, p = FakeDb(), MockProvider(text=GOOD)
    c = setup(fixture_model, p, db)
    post(c, org_id=ORG)
    again = post(c, org_id=ORG).json()
    assert again["status"] == "ok" and again["deduplicated"] is True and p.calls == 1
    settles = [x[1] for x in db.calls if x[0] == "settle_vision_budget_signed"]
    assert settles[-1]["p_actual"] == 0


def test_void_rpc_204_is_success_not_a_settle_failure(fixture_model, caplog):
    db, p = FakeDb(), MockProvider(text=GOOD)
    with caplog.at_level("WARNING", logger="roadshield.vision_db"):
        r = post(setup(fixture_model, p, db), org_id=ORG).json()
    assert r["status"] == "ok"
    assert any(c[0] == "settle_vision_budget_signed" for c in db.calls)
    assert "settle failed" not in caplog.text


def test_db_client_rpc_handles_empty_and_json_bodies():
    from app.vision_db import DbClient

    def handler(req):
        name = req.url.path.rsplit("/", 1)[-1]
        if name == "void204":
            return httpx.Response(204)
        if name == "empty200":
            return httpx.Response(200, content=b"")
        if name == "boom":
            return httpx.Response(500, json={"message": "x"})
        return httpx.Response(200, json="abc")

    db = DbClient("https://db.example.invalid", "pk", "tok", client=httpx.Client(transport=httpx.MockTransport(handler)))
    assert db.rpc("void204", {}) is None
    assert db.rpc("empty200", {}) is None
    assert db.rpc("value", {}) == "abc"
    with pytest.raises(httpx.HTTPStatusError):
        db.rpc("boom", {})
