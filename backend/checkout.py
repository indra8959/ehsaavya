"""Razorpay order creation and server-side payment reconciliation."""

import hmac
import json
import os
import re
import secrets
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from functools import lru_cache
from typing import Annotated, Literal
from urllib.parse import quote, unquote
from urllib.request import urlopen

import requests
from anyio import CancelScope
from gridfs import GridFSBucket, NoFile
from fastapi import APIRouter, HTTPException, Path as RoutePath, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, EmailStr, Field, StringConstraints
from pymongo import ReturnDocument
from starlette.concurrency import run_in_threadpool

from .catalog import inr_per_usd, regional_prices, visitor_country
from .r2_storage import r2_config, remove_r2_file, signed_download, upload_to_r2
from .sessions import SESSION_COOKIE, active_profile
from .tracking import tracking_view, utc_date

router = APIRouter(prefix="/api/checkout")
ShortText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
OrderId = Annotated[str, StringConstraints(pattern=r"^order_[A-Za-z0-9]+$", max_length=60)]
PaymentId = Annotated[str, StringConstraints(pattern=r"^pay_[A-Za-z0-9]+$", max_length=60)]
Token = Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{64}$")]


class CartItem(BaseModel):
    bookId: ShortText
    variantId: ShortText


class Delivery(BaseModel):
    name: ShortText
    email: EmailStr
    phone: str = Field(pattern=r"^(\+91)?[6-9][0-9]{9}$")
    address: Annotated[str, StringConstraints(strip_whitespace=True, min_length=4, max_length=250)]
    apartment: str = Field(default="", max_length=100)
    city: ShortText
    state: ShortText
    pin: str = Field(pattern=r"^[1-9][0-9]{5}$")


class Checkout(BaseModel):
    expectedAmount: int | None = Field(default=None, ge=1)
    pricingCurrency: Literal["INR", "USD"] | None = None
    items: list[CartItem] = Field(min_length=1, max_length=9)
    delivery: Delivery
    method: Literal["upi", "card", "netbanking"]


class OrderAccess(BaseModel):
    orderId: OrderId


class LegacyReceipt(OrderAccess):
    token: Token


class OrderListRequest(BaseModel):
    legacy: list[LegacyReceipt] = Field(default_factory=list, max_length=100)


class PaymentVerification(OrderAccess):
    paymentId: PaymentId
    signature: Token


def require_same_origin(request: Request):
    local = "http://127.0.0.1:5173,http://localhost:5173"
    allowed = {
        origin.strip().rstrip("/")
        for origin in os.getenv("CHECKOUT_ORIGINS", local).split(",")
        if origin.strip()
    }
    if request.headers.get("origin") not in allowed:
        raise HTTPException(403, "Open checkout from the storefront.")


def razorpay_keys():
    key = os.getenv("RAZORPAY_KEY_ID")
    secret = os.getenv("RAZORPAY_KEY_SECRET")
    if not key or not secret:
        raise HTTPException(503, "Online payment is not configured yet.")
    return key, secret


def razorpay_request(method, path, **kwargs):
    try:
        response = requests.request(
            method, f"https://api.razorpay.com/v1/{path}", auth=razorpay_keys(), timeout=10, **kwargs,
        )
        response.raise_for_status()
        return response.json()
    except (requests.RequestException, ValueError) as exc:
        raise HTTPException(502, "Could not reach Razorpay. Please try again.") from exc


def require_customer(request):
    db = request.app.state.db
    user = active_profile(db, request.cookies.get(SESSION_COOKIE))
    if user is None:
        raise HTTPException(401, "Sign in to access your orders.")
    return user


def order_record(request, access):
    user = require_customer(request)
    orders = request.app.state.db.checkout_orders
    record = orders.find_one({"_id": access.orderId, "user_id": user["_id"]})
    if record is None:
        raise HTTPException(404, "Checkout order not found.")
    return orders, record


@router.post("/order-history")
def order_history(payload: OrderListRequest, request: Request, response: Response):
    require_same_origin(request)
    user = require_customer(request)
    orders = request.app.state.db.checkout_orders
    migrated = []
    for receipt in payload.legacy:
        owned = orders.find_one({"_id": receipt.orderId, "user_id": user["_id"]}, {"_id": 1})
        if owned or orders.update_one(
            {"_id": receipt.orderId, "user_id": {"$exists": False},
             "delivery.email": {"$regex": "^" + re.escape(user["email"]) + "$", "$options": "i"},
             "token_hash": sha256(receipt.token.encode()).hexdigest()},
            {"$set": {"user_id": user["_id"]}, "$unset": {"token_hash": ""}},
        ).modified_count:
            migrated.append(receipt.orderId)
    response.headers["Cache-Control"] = "no-store"
    entries = orders.find({"user_id": user["_id"]}, {"_id": 1, "status": 1, "amount": 1, "created_at": 1, "cancellation.status": 1})
    return {"migrated": migrated, "orders": [
        {"orderId": entry["_id"], "status": entry["status"], "amount": entry["amount"],
         "createdAt": utc_date(entry["created_at"]),
         "cancellationStatus": entry.get("cancellation", {}).get("status")}
        for entry in entries.sort("created_at", -1)
    ]}


@router.post("/resume")
def resume_order(access: OrderAccess, request: Request, response: Response):
    require_same_origin(request)
    _, order = order_record(request, access)
    if order.get("cancellation", {}).get("status") in {"requested", "approved"}:
        raise HTTPException(409, "Payment is unavailable while cancellation is requested or approved.")
    if order["status"] != "pending":
        raise HTTPException(409, "This order is already paid. Open it from Orders.")
    key, _ = razorpay_keys()
    response.headers["Cache-Control"] = "no-store"
    return {"orderId": order["_id"], "amount": order["amount"],
            "regularAmount": order.get("regular_amount", order["amount"]), "currency": "INR", "key": key,
            "method": order["method"], "items": order["items"], "pricing": order.get("pricing")}


def reconcile(orders, record, payment):
    if (
        payment.get("order_id") != record["_id"]
        or payment.get("amount") != record["amount"]
        or payment.get("currency") != "INR"
    ):
        raise HTTPException(400, "The payment does not match this order.")
    if payment.get("status") != "captured" or payment.get("amount_refunded", 0) != 0:
        return {"status": "pending", "orderId": record["_id"]}
    orders.update_one({"_id": record["_id"], "status": "pending"}, {"$set": {
        "status": "paid", "payment_id": payment["id"], "payment_method": payment.get("method"),
        "paid_at": datetime.now(timezone.utc),
    }})
    return {"status": "paid", "orderId": record["_id"]}


@router.get("/config")
def checkout_config():
    return {"ready": bool(os.getenv("RAZORPAY_KEY_ID") and os.getenv("RAZORPAY_KEY_SECRET"))}


@lru_cache(maxsize=512)
def lookup_pin(pin: str):
    try:
        with urlopen(f"https://api.postalpincode.in/pincode/{pin}", timeout=6) as result:
            response = json.load(result)
        offices = response[0].get("PostOffice") or []
    except (OSError, ValueError, IndexError, KeyError, TypeError, AttributeError) as error:
        raise HTTPException(503, "PIN lookup is temporarily unavailable.") from error
    for office in offices:
        if office.get("District") and office.get("State"):
            return {"city": office["District"], "state": office["State"]}
    raise HTTPException(404, "No delivery locality was found for this PIN code.")


@router.get("/pincode/{pin}")
def delivery_pincode(pin: Annotated[str, RoutePath(pattern=r"^[1-9][0-9]{5}$")]):
    return lookup_pin(pin)


@router.post("/orders")
def create_order(payload: Checkout, request: Request):
    require_same_origin(request)
    db = request.app.state.db
    user = active_profile(db, request.cookies.get(SESSION_COOKIE))
    if user is None:
        raise HTTPException(401, "Sign in before placing an order.")
    key, _ = razorpay_keys()
    items = [(item.bookId, item.variantId) for item in payload.items]
    if len(items) != len(set(items)):
        raise HTTPException(400, "Review the selected editions in your cart.")
    books = {book["_id"]: book for book in db.products.find(
        {"_id": {"$in": list({book_id for book_id, _ in items})}, "active": True},
        {"title": 1, "variants": 1},
    )}
    country = visitor_country(request)
    currency = "INR" if country == "IN" else "USD" if country else (payload.pricingCurrency or "INR")
    rate = inr_per_usd()
    multiplier = rate if currency == "USD" else 1
    line_items = []
    pricing_subtotal = pricing_total = 0
    for item in payload.items:
        book = books.get(item.bookId, {})
        edition = next((variant for variant in book.get("variants", []) if variant["id"] == item.variantId), None)
        prices = regional_prices(edition, currency, rate) if edition else None
        if prices is None:
            raise HTTPException(409, "An edition is unavailable. Refresh your cart and try again.")
        regular, price = prices
        pricing_subtotal += regular
        pricing_total += price
        line_items.append({**item.model_dump(), "unit_price": price * multiplier,
                           "bookTitle": book["title"], "variantName": edition["name"]})
    amount = pricing_total * multiplier
    regular_amount = pricing_subtotal * multiplier
    pricing = {"currency": currency, "subtotal": pricing_subtotal, "total": pricing_total}
    if payload.expectedAmount is not None and amount != payload.expectedAmount:
        raise HTTPException(409, "Pricing has changed. Refresh the page and review your cart total.")
    receipt = "lv_" + secrets.token_hex(12)
    order = razorpay_request("POST", "orders", json={"amount": amount, "currency": "INR", "receipt": receipt})
    db.checkout_orders.insert_one({
        "_id": order["id"], "user_id": user["_id"],
        "amount": amount, "regular_amount": regular_amount, "pricing": pricing, "items": line_items,
        "delivery": payload.delivery.model_dump(), "method": payload.method,
        "currency": "INR", "status": "pending", "created_at": datetime.now(timezone.utc),
    })
    return {"orderId": order["id"], "amount": amount, "regularAmount": regular_amount, "pricing": pricing,
            "currency": "INR", "key": key}


@router.post("/verify")
def verify_payment(payload: PaymentVerification, request: Request):
    require_same_origin(request)
    orders, record = order_record(request, payload)
    _, secret = razorpay_keys()
    message = f"{record['_id']}|{payload.paymentId}".encode()
    signature = hmac.new(secret.encode(), message, sha256).hexdigest()
    if not hmac.compare_digest(signature, payload.signature):
        raise HTTPException(400, "Razorpay payment signature could not be verified.")
    payment = razorpay_request("GET", f"payments/{payload.paymentId}")
    return reconcile(orders, record, payment)


@router.post("/status")
def payment_status(payload: OrderAccess, request: Request):
    require_same_origin(request)
    orders, record = order_record(request, payload)
    if record["status"] == "paid":
        return {"status": "paid", "orderId": record["_id"]}
    data = razorpay_request("GET", f"orders/{record['_id']}/payments")
    for payment in data.get("items", []):
        if payment.get("status") == "captured":
            return reconcile(orders, record, payment)
    if record.get("cancellation", {}).get("status") in {"requested", "approved"}:
        raise HTTPException(409, "Payment is unavailable while cancellation is requested or approved.")
    status = "processing" if any(payment.get("status") == "authorized" for payment in data.get("items", [])) else "pending"
    return {"status": status, "orderId": record["_id"]}


CANCELLATION_WINDOW = timedelta(hours=24)


def cancellation_view(record):
    cancellation = record.get("cancellation")
    if cancellation:
        return {
            "status": cancellation["status"], "reason": cancellation.get("reason", ""),
            "requestedAt": utc_date(cancellation.get("requested_at")),
            "resolvedAt": utc_date(cancellation.get("resolved_at")), "note": cancellation.get("note", ""),
        }
    return None


class CancellationRequest(OrderAccess):
    reason: str = Field(default="", max_length=500)


@router.post("/cancellation")
def request_cancellation(payload: CancellationRequest, request: Request, response: Response):
    require_same_origin(request)
    orders, record = order_record(request, payload)
    now = datetime.now(timezone.utc)
    if record.get("cancellation"):
        raise HTTPException(409, "A cancellation request already exists for this order.")
    if now >= utc_date(record["created_at"]) + CANCELLATION_WINDOW:
        raise HTTPException(409, "Cancellation requests close 24 hours after the order is placed.")
    saved = orders.find_one_and_update(
        {"_id": record["_id"], "user_id": record["user_id"], "cancellation": {"$exists": False},
         "created_at": {"$gt": now - CANCELLATION_WINDOW}},
        {"$set": {"cancellation": {"status": "requested", "reason": payload.reason.strip(), "requested_at": now}}},
        return_document=ReturnDocument.AFTER,
    )
    if not saved:
        raise HTTPException(409, "This cancellation request could not be created. Refresh the order.")
    response.headers["Cache-Control"] = "no-store"
    return {"cancellation": cancellation_view(saved)}


@router.post("/order-details")
def view_order(payload: OrderAccess, request: Request, response: Response):
    require_same_origin(request)
    _, record = order_record(request, payload)
    response.headers["Cache-Control"] = "no-store"
    return {
        "orderId": record["_id"],
        "status": record["status"],
        "amount": record["amount"],
        "items": record["items"],
        "delivery": record["delivery"],
        "paymentId": record.get("payment_id"),
        "paymentMethod": record.get("payment_method") or record.get("method"),
        "createdAt": utc_date(record["created_at"]),
        "paidAt": utc_date(record.get("paid_at")),
        "tracking": tracking_view(record),
        "cancellation": cancellation_view(record),
        "cancellationDeadline": utc_date(record["created_at"]) + CANCELLATION_WINDOW,
    }


class CustomizationFields(BaseModel):
    title: str = Field(default="", max_length=150)
    author: str = Field(default="", max_length=150)
    front: str = Field(default="", max_length=6000)
    back: str = Field(default="", max_length=6000)
    story: str = Field(default="", max_length=60_000)
    chats: str = Field(default="", max_length=60_000)
    other: str = Field(default="", max_length=6000)


class CustomizationUpdate(OrderAccess):
    fields: CustomizationFields
    submit: bool = False


class FileAccess(OrderAccess):
    fileId: Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{32}$")]


FileCategory = Literal["front", "back", "story", "chats", "other"]
CUSTOMIZATION_BUCKET = "customization_uploads"
FILE_FIELDS = {"order_id": 0, "data": 0}


def paid_order(request, access):
    require_same_origin(request)
    orders, record = order_record(request, access)
    if record["status"] != "paid":
        raise HTTPException(403, "Customization opens after payment is confirmed.")
    return orders, record


def customization_view(db, record):
    draft = record.get("customization", {})
    files = db.customization_files.find({"order_id": record["_id"]}, FILE_FIELDS).sort("created_at", 1)
    return {
        "fields": CustomizationFields(**draft.get("fields", {})),
        "submittedAt": utc_date(draft.get("submitted_at")),
        "files": [
            {
                "id": file["_id"], "name": file["name"], "size": file["size"],
                "category": file["category"], "downloadable": bool(file.get("r2_key") or file.get("gridfs")),
            }
            for file in files
        ],
    }


@router.post("/customization")
def get_customization(access: OrderAccess, request: Request, response: Response):
    _, record = paid_order(request, access)
    response.headers["Cache-Control"] = "no-store"
    return customization_view(request.app.state.db, record)


@router.post("/customization/save")
def save_customization(payload: CustomizationUpdate, request: Request, response: Response):
    orders, record = paid_order(request, payload)
    db = request.app.state.db
    if record.get("cancellation", {}).get("status") == "approved":
        raise HTTPException(409, "This order has been cancelled.")
    fields = payload.fields.model_dump()
    now = datetime.now(timezone.utc)
    updates = {"customization.fields": fields, "customization.updated_at": now}
    if payload.submit:
        if not any(value.strip() for value in fields.values()) and not db.customization_files.find_one(
            {"order_id": record["_id"]}, {"_id": 1},
        ):
            raise HTTPException(400, "Add customization details or attach a file before submitting.")
        updates["customization.submitted_at"] = now

    saved = orders.find_one_and_update(
        {"_id": record["_id"], "status": "paid", "cancellation.status": {"$ne": "approved"}},
        {"$set": updates},
        return_document=ReturnDocument.AFTER,
    )
    response.headers["Cache-Control"] = "no-store"
    if not saved:
        raise HTTPException(409, "This order is no longer available for customization.")
    return customization_view(db, saved)


@router.post("/customization/files/{order_id}")
async def upload_customization_file(
    order_id: OrderId, category: FileCategory, request: Request,
):
    access = OrderAccess(orderId=order_id)
    _, record = await run_in_threadpool(paid_order, request, access)
    if record.get("cancellation", {}).get("status") == "approved":
        raise HTTPException(409, "This order has been cancelled.")
    name = unquote(request.headers.get("x-file-name", "")).strip()
    if not name or len(name) > 180 or any(char in name for char in "/\\\r\n\x00"):
        raise HTTPException(400, "Enter a valid file name.")
    db = request.app.state.db
    storage = r2_config()
    if storage:
        file_id = secrets.token_hex(16)
        key = f"orders/{order_id}/{file_id}"
        size = await upload_to_r2(storage, key, request.stream())
        try:
            await run_in_threadpool(db.customization_files.insert_one, {
                "_id": file_id, "order_id": order_id, "category": category, "name": name,
                "size": size, "r2_key": key, "created_at": datetime.now(timezone.utc),
            })
        except BaseException:
            with CancelScope(shield=True):
                await run_in_threadpool(remove_r2_file, key)
            raise
        return {"id": file_id, "name": name, "size": size, "category": category, "downloadable": True}
    bucket = GridFSBucket(db, bucket_name=CUSTOMIZATION_BUCKET)
    file_id = secrets.token_hex(16)
    upload = await run_in_threadpool(
        bucket.open_upload_stream_with_id, file_id, name,
        metadata={"order_id": order_id, "category": category},
    )
    size = 0
    closed = False
    try:
        async for chunk in request.stream():
            if chunk:
                await run_in_threadpool(upload.write, chunk)
                size += len(chunk)
        if not size:
            raise HTTPException(400, "This file is empty.")
        await run_in_threadpool(upload.close)
        closed = True
        await run_in_threadpool(db.customization_files.insert_one, {
            "_id": file_id, "order_id": order_id, "category": category,
            "name": name, "size": size, "gridfs": True,
            "created_at": datetime.now(timezone.utc),
        })
    except BaseException:
        with CancelScope(shield=True):
            if closed:
                await run_in_threadpool(delete_gridfs_file, bucket, file_id)
            else:
                await run_in_threadpool(upload.abort)
        raise
    return {"id": file_id, "name": name, "size": size, "category": category, "downloadable": True}


def delete_gridfs_file(bucket, file_id):
    try:
        bucket.delete(file_id)
    except NoFile:
        pass


@router.post("/customization/remove-file")
def remove_customization_file(access: FileAccess, request: Request):
    _, record = paid_order(request, access)
    db = request.app.state.db
    selector = {"_id": access.fileId, "order_id": record["_id"]}
    attachment = db.customization_files.find_one(selector, {"gridfs": 1, "r2_key": 1})
    if not attachment:
        raise HTTPException(404, "Attachment not found.")
    if attachment.get("r2_key"):
        remove_r2_file(attachment["r2_key"])
    elif attachment.get("gridfs"):
        delete_gridfs_file(GridFSBucket(db, bucket_name=CUSTOMIZATION_BUCKET), access.fileId)
    db.customization_files.delete_one(selector)
    return {"removed": True}


def customization_attachment(db, order_id, file_id):
    attachment = db.customization_files.find_one(
        {"_id": file_id, "order_id": order_id}, {"r2_key": 1, "name": 1, "gridfs": 1},
    )
    if not attachment or not (attachment.get("r2_key") or attachment.get("gridfs")):
        raise HTTPException(404, "Attachment not found.")
    return attachment


def gridfs_attachment(db, order_id, file_id):
    attachment = customization_attachment(db, order_id, file_id)
    if not attachment.get("gridfs"):
        raise HTTPException(404, "Attachment not found.")
    try:
        stream = GridFSBucket(db, bucket_name=CUSTOMIZATION_BUCKET).open_download_stream(file_id)
    except NoFile:
        raise HTTPException(404, "Attachment not found.") from None

    def chunks():
        try:
            while chunk := stream.readchunk():
                yield chunk
        finally:
            stream.close()

    return StreamingResponse(chunks(), media_type="application/octet-stream", headers={
        "Content-Disposition": f"attachment; filename*=UTF-8''{quote(attachment['name'], safe='')}",
        "Content-Length": str(stream.length), "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
    })


@router.get("/customization/attachments/{order_id}/{file_id}")
def customer_gridfs_attachment(
    order_id: OrderId, file_id: Annotated[str, RoutePath(pattern=r"^[a-f0-9]{32}$")], request: Request,
):
    _, record = order_record(request, OrderAccess(orderId=order_id))
    if record["status"] != "paid":
        raise HTTPException(403, "Customization opens after payment is confirmed.")
    return gridfs_attachment(request.app.state.db, order_id, file_id)


@router.post("/customization/download")
def download_customization_file(access: FileAccess, request: Request, response: Response):
    _, record = paid_order(request, access)
    attachment = customization_attachment(request.app.state.db, record["_id"], access.fileId)
    response.headers["Cache-Control"] = "no-store"
    url = signed_download(attachment["r2_key"], attachment["name"]) if attachment.get("r2_key") else (
        f"/api/checkout/customization/attachments/{record['_id']}/{access.fileId}"
    )
    return {"url": url, "name": attachment["name"]}
