"""First-party, session-level storefront analytics."""

from datetime import datetime, time, timedelta, timezone
from functools import lru_cache
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from pymongo.errors import DuplicateKeyError

from .admin import ORDER_TIMEZONE, require_admin, require_origin

router = APIRouter()
RETENTION_DAYS = 90
PAGES = {"/", "/cart", "/checkout", "/login", "/signup", "/privacy-policy", "/terms-and-conditions"}


class VisitEvent(BaseModel):
    model_config = ConfigDict(extra="forbid")

    eventId: str = Field(pattern=r"^[a-f0-9]{32}$")
    sessionId: str = Field(pattern=r"^[a-f0-9]{32}$")
    event: Literal["page_view", "add_to_cart"]
    page: str = Field(max_length=100)
    source: Literal["direct", "search", "social", "referral"]


@lru_cache(maxsize=4)
def events_collection(database):
    events = database.storefront_analytics
    events.create_index("recorded_at", expireAfterSeconds=RETENTION_DAYS * 86400)
    return events


@router.post("/api/analytics/events", status_code=204, dependencies=[Depends(require_origin)])
def capture_event(payload: VisitEvent, request: Request):
    if request.headers.get("sec-gpc") == "1" or request.headers.get("dnt") == "1":
        return Response(status_code=204)
    db = request.app.state.db
    product_id = payload.page.removeprefix("/products/")
    if product_id != payload.page:
        allowed = db.products.find_one({"_id": product_id, "active": True}, {"_id": 1}) is not None
    else:
        allowed = payload.event == "page_view" and payload.page in PAGES
    if not allowed:
        raise HTTPException(422, "Unknown storefront page.")
    events = events_collection(request.app.state.db)
    try:
        events.insert_one({
            "_id": payload.eventId,
            "session": payload.sessionId,
            "event": payload.event,
            "page": payload.page,
            "source": payload.source,
            "recorded_at": datetime.now(timezone.utc),
        })
    except DuplicateKeyError:
        pass
    return Response(status_code=204)


@router.get("/api/admin/analytics", dependencies=[Depends(require_admin)])
def analytics(request: Request, days: Literal["7", "30", "90"] = "7"):
    count = int(days)
    today = datetime.now(ORDER_TIMEZONE).date()
    first_day = today - timedelta(days=count - 1)
    start = datetime.combine(first_day, time.min, ORDER_TIMEZONE)
    end = datetime.combine(today + timedelta(days=1), time.min, ORDER_TIMEZONE)
    window = {"$gte": start, "$lt": end}

    db = request.app.state.db
    events = events_collection(db)
    grouped = next(events.aggregate([
        {"$match": {"recorded_at": window}},
        {"$facet": {
            "totals": [{"$group": {"_id": "$event", "count": {"$sum": 1}}}],
            "sessions": [
                {"$match": {"event": "page_view"}},
                {"$group": {"_id": "$session"}},
                {"$count": "count"},
            ],
            "checkouts": [
                {"$match": {"event": "page_view", "page": "/checkout"}},
                {"$count": "count"},
            ],
            "daily": [
                {"$match": {"event": "page_view"}},
                {"$group": {"_id": {"$dateToString": {
                    "date": "$recorded_at", "format": "%Y-%m-%d", "timezone": "Asia/Kolkata",
                }}, "count": {"$sum": 1}}},
            ],
            "pages": [
                {"$match": {"event": "page_view"}},
                {"$group": {"_id": "$page", "count": {"$sum": 1}}},
                {"$sort": {"count": -1, "_id": 1}},
            ],
            "sources": [
                {"$match": {"event": "page_view"}},
                {"$group": {"_id": "$source", "count": {"$sum": 1}}},
                {"$sort": {"count": -1, "_id": 1}},
            ],
        }},
    ]))
    totals = {row["_id"]: row["count"] for row in grouped["totals"]}
    daily = {row["_id"]: row["count"] for row in grouped["daily"]}

    return {
        "sessions": (grouped["sessions"] or [{"count": 0}])[0]["count"],
        "pageViews": totals.get("page_view", 0),
        "cartClicks": totals.get("add_to_cart", 0),
        "checkoutViews": (grouped["checkouts"] or [{"count": 0}])[0]["count"],
        "paidOrders": db.checkout_orders.count_documents({"status": "paid", "paid_at": window}),
        "daily": [
            {"date": day, "count": daily.get(day, 0)}
            for offset in range(count)
            for day in [(first_day + timedelta(days=offset)).isoformat()]
        ],
        "pages": [{"page": row["_id"], "count": row["count"]} for row in grouped["pages"]],
        "sources": [{"source": row["_id"], "count": row["count"]} for row in grouped["sources"]],
    }
