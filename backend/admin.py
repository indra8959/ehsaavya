"""Dedicated administrator authentication and order operations."""

import os
import re
import secrets
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal
from typing import Annotated, Literal
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field, StringConstraints
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from .checkout import CustomizationFields, cancellation_view, customization_attachment, customization_view, gridfs_attachment
from .email_auth import password_matches
from .r2_storage import signed_download
from .sessions import session_key
from .tracking import MILESTONES, tracking_view, update_tracking, utc_date

router = APIRouter(prefix="/api/admin")
COOKIE = "love_vault_admin"
COOKIE_PATH = "/api/admin"
SESSION_AGE = timedelta(hours=4)
ADMIN_ID_PATTERN = r"^[a-z0-9][a-z0-9._-]{2,63}$"
OrderId = Annotated[str, StringConstraints(pattern=r"^order_[a-zA-Z0-9]+$")]
FileId = Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{32}$")]
ORDER_TIMEZONE = ZoneInfo("Asia/Kolkata")
Price = Annotated[Decimal, Query(ge=0, max_digits=12, decimal_places=2)]
USER_FIELDS = {"name": 1, "email": 1, "mobile": 1}
ORDER_SUMMARY_FIELDS = {
    "status": 1, "amount": 1, "currency": 1, "created_at": 1, "user_id": 1,
    "delivery.name": 1, "fulfillment.stage": 1, "customization.submitted_at": 1, "cancellation.status": 1,
}


class Login(BaseModel):
    adminId: str = Field(min_length=3, max_length=64)
    password: str = Field(min_length=1, max_length=128)


class TrackingUpdate(BaseModel):
    stage: str = Field(max_length=40)
    carrier: str = Field(default="", max_length=120)
    number: str = Field(default="", max_length=120)
    url: str = Field(default="", max_length=500)


class BookUpdate(BaseModel):
    fields: CustomizationFields
    version: datetime | None


def require_origin(request: Request):
    origins = os.getenv("APP_ALLOWED_ORIGINS", "").split(",")
    origins.append(os.getenv("APP_ORIGIN", "http://127.0.0.1:5173"))
    if request.headers.get("origin") not in {origin.strip() for origin in origins if origin.strip()}:
        raise HTTPException(403, "Open the admin panel from the configured app address.")


def cookie_options(request: Request):
    return {
        "path": COOKIE_PATH,
        "httponly": True,
        "samesite": "strict",
        "secure": request.url.scheme == "https" or os.getenv("APP_ORIGIN", "").startswith("https://"),
    }


def require_admin(request: Request):
    token = request.cookies.get(COOKIE, "")
    db = request.app.state.db
    if re.fullmatch(r"[0-9a-f]{64}", token):
        entry = db.admin_sessions.find_one({
            "_id": session_key(token),
            "expires_at": {"$gt": datetime.now(timezone.utc)},
        })
        if entry and db.admin_accounts.find_one({"_id": entry["admin_id"], "enabled": True}, {"_id": 1}):
            return entry["admin_id"]
    raise HTTPException(401, "Sign in as an administrator.")


def throttle_attempt(db, key, limit):
    now = datetime.now(timezone.utc)
    bucket = int(now.timestamp()) // 900
    selector = {"_id": session_key(f"{key}:{bucket}")}
    update = {"$inc": {"count": 1}, "$setOnInsert": {"expires_at": now + timedelta(minutes=30)}}
    try:
        attempt = db.admin_login_attempts.find_one_and_update(
            selector, update, upsert=True, return_document=ReturnDocument.AFTER,
        )
    except DuplicateKeyError:
        attempt = db.admin_login_attempts.find_one_and_update(
            selector, update, return_document=ReturnDocument.AFTER,
        )
    if attempt["count"] > limit:
        raise HTTPException(429, "Too many attempts. Try again in 15 minutes.")


@router.post("/login")
def login(payload: Login, request: Request, response: Response):
    require_origin(request)
    db = request.app.state.db
    admin_id = payload.adminId.strip().lower()
    throttle_attempt(db, f"ip:{request.client.host if request.client else 'unknown'}", 60)
    if not re.fullmatch(ADMIN_ID_PATTERN, admin_id):
        raise HTTPException(401, "Invalid admin ID or password.")
    throttle_attempt(db, f"account:{admin_id}", 10)
    account = db.admin_accounts.find_one({"_id": admin_id, "enabled": True})
    if not account or not password_matches(account["password_hash"], payload.password):
        raise HTTPException(401, "Invalid admin ID or password.")

    previous = request.cookies.get(COOKIE)
    if previous:
        db.admin_sessions.delete_one({"_id": session_key(previous)})
    token = secrets.token_hex(32)
    db.admin_sessions.insert_one({
        "_id": session_key(token),
        "admin_id": admin_id,
        "expires_at": datetime.now(timezone.utc) + SESSION_AGE,
    })
    response.set_cookie(COOKIE, token, max_age=int(SESSION_AGE.total_seconds()), **cookie_options(request))
    return {"adminId": admin_id}


@router.get("/session")
def session(admin_id: str = Depends(require_admin)):
    return {"adminId": admin_id}


@router.post("/logout", dependencies=[Depends(require_origin)])
def logout(request: Request, response: Response):
    token = request.cookies.get(COOKIE)
    if token:
        request.app.state.db.admin_sessions.delete_one({"_id": session_key(token)})
    response.delete_cookie(COOKIE, **cookie_options(request))
    return {"ok": True}


def order_summary(record):
    return {
        "id": record["_id"],
        "cancellationStatus": record.get("cancellation", {}).get("status"),
        "customer": record.get("delivery", {}).get("name"),
        "status": record["status"],
        "amount": record["amount"],
        "currency": record.get("currency", "INR"),
        "createdAt": utc_date(record.get("created_at")),
        "stage": record.get("fulfillment", {}).get("stage", "confirmed") if record["status"] == "paid" else None,
        "submittedAt": utc_date(record.get("customization", {}).get("submitted_at")),
    }


def user_view(record):
    return {"id": str(record["_id"]), **{field: record.get(field) for field in USER_FIELDS}}


def page_view(cursor, page, view):
    size = 25
    records = list(cursor.skip((page - 1) * size).limit(size + 1))
    return {"items": [view(record) for record in records[:size]], "hasNext": len(records) > size}


def get_order(request, order_id):
    db = request.app.state.db
    record = db.checkout_orders.find_one({"_id": order_id})
    if record is None:
        raise HTTPException(404, "Order not found.")
    return db, record


@router.get("/orders", dependencies=[Depends(require_admin)])
def orders(
    request: Request,
    page: int = Query(1, ge=1),
    q: str = Query("", max_length=100),
    date_from: date | None = None,
    date_to: date | None = None,
    payment: Literal["pending", "paid"] | None = None,
    stage: str | None = Query(None, max_length=40),
    min_price: Price | None = None,
    max_price: Price | None = None,
    cancellation: Literal["requested", "approved", "rejected"] | None = None,
):
    query = {}
    if q.strip():
        prefix = {"$regex": "^" + re.escape(q.strip()), "$options": "i"}
        query["$or"] = [{"_id": prefix}, {"delivery.name": prefix}, {"delivery.email": prefix}]
    if date_from and date_to and date_from > date_to:
        raise HTTPException(422, "Choose an end date on or after the start date.")
    if date_to == date.max:
        raise HTTPException(422, "Choose an earlier end date.")
    if min_price is not None and max_price is not None and min_price > max_price:
        raise HTTPException(422, "Maximum price must be at least the minimum price.")

    dates = {}
    if date_from:
        dates["$gte"] = datetime.combine(date_from, time.min, ORDER_TIMEZONE)
    if date_to:
        dates["$lt"] = datetime.combine(date_to + timedelta(days=1), time.min, ORDER_TIMEZONE)
    if dates:
        query["created_at"] = dates
    amounts = {}
    if min_price is not None:
        amounts["$gte"] = int(min_price * 100)
    if max_price is not None:
        amounts["$lte"] = int(max_price * 100)
    if amounts:
        query["amount"] = amounts
    if payment:
        query["status"] = payment
    if cancellation:
        query["cancellation.status"] = cancellation
    if stage:
        if stage not in MILESTONES:
            raise HTTPException(422, "Choose a valid fulfillment status.")
        query["status"] = payment or "paid"
        if payment == "pending":
            return {"items": [], "hasNext": False, "stages": MILESTONES}
        if stage == "confirmed":
            query["fulfillment.stage"] = {"$in": [None, "confirmed"]}
        else:
            query["fulfillment.stage"] = stage
    cursor = request.app.state.db.checkout_orders.find(query, ORDER_SUMMARY_FIELDS).sort([("created_at", -1), ("_id", -1)])
    return {**page_view(cursor, page, order_summary), "stages": MILESTONES}


@router.get("/users", dependencies=[Depends(require_admin)])
def users(request: Request, page: int = Query(1, ge=1), q: str = Query("", max_length=100)):
    query = {}
    if q.strip():
        prefix = {"$regex": "^" + re.escape(q.strip()), "$options": "i"}
        query["$or"] = [{field: prefix} for field in USER_FIELDS]
    cursor = request.app.state.db.users.find(query, USER_FIELDS).sort("_id", 1)
    return page_view(cursor, page, user_view)


@router.get("/orders/{order_id}", dependencies=[Depends(require_admin)])
def order(order_id: OrderId, request: Request):
    db, record = get_order(request, order_id)
    customer = db.users.find_one({"_id": record["user_id"]}, USER_FIELDS) if record.get("user_id") else None
    return {
        **order_summary(record),
        "items": record.get("items", []),
        "delivery": record.get("delivery", {}),
        "customerAccount": user_view(customer) if customer else None,
        "tracking": tracking_view(record),
        "cancellation": cancellation_view(record),
        "stages": MILESTONES,
        "customization": customization_view(db, record) if record["status"] == "paid" else None,
        "bookVersion": utc_date(record.get("customization", {}).get("updated_at")),
    }


class CancellationDecision(BaseModel):
    status: Literal["approved", "rejected"]
    note: str = Field(default="", max_length=500)


@router.patch("/orders/{order_id}/cancellation", dependencies=[Depends(require_origin)])
def decide_cancellation(
    order_id: OrderId, payload: CancellationDecision, request: Request,
    administrator: str = Depends(require_admin),
):
    orders = request.app.state.db.checkout_orders
    saved = orders.find_one_and_update(
        {"_id": order_id, "cancellation.status": "requested"},
        {"$set": {
            "cancellation.status": payload.status, "cancellation.note": payload.note.strip(),
            "cancellation.resolved_at": datetime.now(timezone.utc), "cancellation.resolved_by": administrator,
        }},
        return_document=ReturnDocument.AFTER,
    )
    if not saved:
        raise HTTPException(409, "There is no pending cancellation request for this order.")
    return {"cancellation": cancellation_view(saved)}


@router.patch("/orders/{order_id}/tracking", dependencies=[Depends(require_admin), Depends(require_origin)])
def edit_tracking(order_id: OrderId, payload: TrackingUpdate, request: Request):
    shipment = None
    carrier, number, url = (value.strip() for value in (payload.carrier, payload.number, payload.url))
    if carrier or number or url:
        if not carrier or not number:
            raise HTTPException(422, "Enter both the courier and tracking number.")
        if url:
            try:
                parsed = urlsplit(url)
                valid = parsed.scheme == "https" and parsed.hostname and not parsed.username and not parsed.password
            except ValueError:
                valid = False
            if not valid:
                raise HTTPException(422, "Use the courier’s HTTPS tracking link.")
        shipment = {"carrier": carrier, "number": number, "url": url or None}
    try:
        update_tracking(request.app.state.db.checkout_orders, order_id, payload.stage, shipment)
    except ValueError as error:
        raise HTTPException(409, str(error)) from error
    return order(order_id, request)


@router.patch("/orders/{order_id}/customization", dependencies=[Depends(require_admin), Depends(require_origin)])
def edit_book(order_id: OrderId, payload: BookUpdate, request: Request):
    result = request.app.state.db.checkout_orders.update_one(
        {"_id": order_id, "status": "paid", "customization.updated_at": payload.version},
        {"$set": {"customization.fields": payload.fields.model_dump(),
                  "customization.updated_at": datetime.now(timezone.utc)}},
    )
    if not result.matched_count:
        raise HTTPException(409, "This paid order was changed. Reload it before editing.")
    return order(order_id, request)


@router.get("/orders/{order_id}/files/{file_id}", dependencies=[Depends(require_admin)])
def download(order_id: OrderId, file_id: FileId, request: Request):
    attachment = customization_attachment(request.app.state.db, order_id, file_id)
    url = signed_download(attachment["r2_key"], attachment["name"]) if attachment.get("r2_key") else (
        f"/api/admin/orders/{order_id}/files/{file_id}/download"
    )
    return {"url": url}


@router.get("/orders/{order_id}/files/{file_id}/download", dependencies=[Depends(require_admin)])
def download_gridfs_attachment(order_id: OrderId, file_id: FileId, request: Request):
    return gridfs_attachment(request.app.state.db, order_id, file_id)


class EditionPricing(BaseModel):
    price: int = Field(strict=True, ge=1, le=1_000_000)
    offerPrice: int | None = Field(default=None, strict=True, ge=1, le=1_000_000)
    usdPriceCents: int | None = Field(default=None, strict=True, ge=1, le=1_000_000)
    usdOfferCents: int | None = Field(default=None, strict=True, ge=1, le=1_000_000)


@router.get("/products", dependencies=[Depends(require_admin)])
def admin_products(request: Request):
    rows = request.app.state.db.products.find(
        {}, {"title": 1, "active": 1, "variants": 1},
    ).sort([("position", 1), ("_id", 1)])
    return {"products": [{"id": row.pop("_id"), **row} for row in rows]}


@router.patch("/products/{product_id}/editions/{edition_id}/pricing",
              dependencies=[Depends(require_admin), Depends(require_origin)])
def update_product_pricing(product_id: str, edition_id: str, payload: EditionPricing, request: Request):
    if payload.offerPrice is not None and payload.offerPrice >= payload.price:
        raise HTTPException(422, "Offer price must be lower than the regular price.")
    if payload.usdOfferCents is not None and (payload.usdPriceCents is None or payload.usdOfferCents >= payload.usdPriceCents):
        raise HTTPException(422, "Enter a USD regular price higher than the USD offer price.")
    match = {"_id": product_id, "variants.id": edition_id}
    prices = payload.model_dump(exclude_unset=True)
    update = {"$set": {f"variants.$.{field}": value for field, value in prices.items()}}
    result = request.app.state.db.products.update_one(match, update)
    if not result.matched_count:
        raise HTTPException(404, "Product edition not found.")
    return prices
