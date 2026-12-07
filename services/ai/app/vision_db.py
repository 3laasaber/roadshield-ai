"""Database-backed budget and case retrieval for the vision pilot.

The service never holds a service-role key. Every call forwards the CALLER'S OWN access token to
PostgREST, so row-level security and the RPCs' role checks decide what is allowed (tenant
isolation stays in Postgres). Any failure fails closed: no budget -> no paid call; no cases ->
analysis without memory.
"""

from __future__ import annotations

import logging
import uuid
from typing import Any

import httpx

from .security import sign

log = logging.getLogger("roadshield.vision_db")


def valid_uuid(v: str | None) -> bool:
    try:
        uuid.UUID(str(v))
        return v is not None
    except ValueError:
        return False


class DbClient:
    def __init__(self, base_url: str, publishable_key: str, token: str, timeout: float = 5.0,
                 client: httpx.Client | None = None):
        self.base = base_url.rstrip("/") + "/rest/v1/rpc/"
        self.headers = {"apikey": publishable_key, "Authorization": f"Bearer {token}",
                        "content-type": "application/json"}
        self.timeout = timeout
        self.client = client or httpx.Client(timeout=timeout)

    def rpc(self, name: str, body: dict[str, Any]) -> Any:
        r = self.client.post(self.base + name, json=body, headers=self.headers, timeout=self.timeout)
        r.raise_for_status()
        # PostgREST answers a void function (e.g. settle_vision_budget_signed) with 204 No Content.
        # An empty body is a successful call with no value, not a parse error.
        if r.status_code == 204 or not r.content.strip():
            return None
        return r.json()


class DbBudget:
    """Durable per-org budget ledger (public.vision_budgets + vision_budget_reservations).

    `reserve` is one atomic UPDATE in SQL and returns a reservation id. `settle` sends the real
    usage with an HMAC only this service can produce, so a client cannot settle its own
    reservation at zero. Without a signing secret the budget refuses (fail closed). One instance
    serves exactly one request.
    """

    def __init__(self, db: DbClient, org_id: str, signing_secret: str):
        self.db, self.org_id, self.secret = db, org_id, signing_secret
        self.reservation: str | None = None

    def reserve(self, n: int) -> bool:
        if not self.secret:
            log.warning("vision budget: no signing secret, refusing the paid call")
            return False
        try:
            rid = self.db.rpc("reserve_vision_budget", {"p_org": self.org_id, "p_tokens": int(n)})
        except Exception:  # noqa: BLE001 — fail closed on ANY error
            log.warning("vision budget reserve failed; refusing the paid call")
            return False
        if not valid_uuid(rid):
            return False  # NULL = refused (disabled or cap reached)
        self.reservation = str(rid)
        return True

    def settle(self, reserved: int, actual: int) -> None:
        if not self.reservation:
            return
        actual = max(int(actual), 0)
        sig = sign(f"vision-settle|{self.reservation}|{actual}", self.secret)
        try:
            self.db.rpc("settle_vision_budget_signed",
                        {"p_reservation": self.reservation, "p_actual": actual, "p_signature": sig})
        except Exception:  # noqa: BLE001
            # The reservation stays held and is later charged in full: the safe direction.
            log.warning("vision budget settle failed; reservation left in place")


def fetch_cases(db: DbClient, org_id: str) -> list[dict[str, Any]]:
    """Human-APPROVED cases of this org only (RLS). Returned rows are untrusted data downstream."""
    try:
        rows = db.rpc("vision_similar_cases", {"p_org": org_id, "p_damage_type": None, "p_limit": 5})
        return rows if isinstance(rows, list) else []
    except Exception:  # noqa: BLE001
        return []
