"""Order-scoped chat book drafts and private preview assets."""

import re
import secrets
from contextlib import closing
from datetime import datetime, timezone
from hashlib import sha256
from typing import Annotated

from bson import BSON
from botocore.exceptions import BotoCoreError, ClientError
from fastapi import APIRouter, Depends, HTTPException, Path, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from .admin import OrderId, get_order, require_admin, require_origin
from .qr_images import read_image
from .r2_storage import r2_config, remove_r2_file, require_r2

router = APIRouter(
    prefix="/api/admin/orders/{order_id}/chat-book",
    dependencies=[Depends(require_admin)],
)
AssetId = Annotated[str, Path(pattern=r"^[0-9a-f-]{36}$")]
DocumentId = Annotated[str, Path(pattern=r"^(original|[0-9a-f]{32})$")]
mutations = [Depends(require_origin)]


class NewDocument(BaseModel):
    title: str = Field(min_length=1, max_length=120)


class BookDraft(BaseModel):
    revision: int = Field(ge=0)
    draft: dict
    pages: list[dict] = Field(max_length=1000)


def document_key(order_id, document_id):
    return order_id if document_id == "original" else f"{order_id}:{document_id}"


def store_asset(order_id, document_id, asset_id, data, content_type):
    client, bucket = require_r2()
    digest = sha256(data).hexdigest()
    key = f"chat-books/{order_id}/{document_id}/{asset_id}/{digest}"
    try:
        client.put_object(Bucket=bucket, Key=key, Body=data, ContentType=content_type)
    except (BotoCoreError, ClientError) as error:
        raise HTTPException(502, "Could not save the chat book asset to private storage.") from error
    return {
        "r2_key": key,
        "url": f"/api/admin/orders/{order_id}/chat-book/{document_id}/assets/{asset_id}",
        "content_type": content_type,
    }


def lookup_document(db, order_id, document_id, projection=None):
    book = db.order_chat_books.find_one(
        {"_id": document_key(order_id, document_id), "deleting": {"$ne": True}}, projection,
    )
    if not book:
        raise HTTPException(404, "Chat book document not found.")
    return book


@router.get("")
def list_books(order_id: OrderId, request: Request):
    db, _ = get_order(request, order_id)
    books = db.order_chat_books.aggregate([
        {"$match": {"$or": [{"order_id": order_id}, {"_id": order_id}]}},
        {"$sort": {"updated_at": -1, "_id": 1}},
        {"$project": {"document_id": 1, "title": 1, "updated_at": 1, "deleting": 1,
                      "pageCount": {"$size": {"$ifNull": ["$pages", []]}}}},
    ])
    return {"documents": [
        {"id": row.get("document_id", "original"), "title": row.get("title", "Original chat book"),
         "pageCount": row["pageCount"], "updatedAt": row.get("updated_at"), "deleting": row.get("deleting", False)}
        for row in books
    ]}


@router.post("", status_code=201, dependencies=mutations)
def create_book(order_id: OrderId, payload: NewDocument, request: Request):
    title = payload.title.strip()
    if not title:
        raise HTTPException(422, "Enter a document title.")
    db, _ = get_order(request, order_id)
    document_id = secrets.token_hex(16)
    db.order_chat_books.insert_one({
        "_id": document_key(order_id, document_id), "order_id": order_id,
        "document_id": document_id, "title": title, "updated_at": datetime.now(timezone.utc),
        "revision": 0, "draft": None, "pages": [],
    })
    return {"id": document_id}


@router.get("/{document_id}")
def read_book(order_id: OrderId, document_id: DocumentId, request: Request):
    db, _ = get_order(request, order_id)
    book = lookup_document(db, order_id, document_id)
    return {"title": book.get("title", "Original chat book"),
            **{key: book[key] for key in ("revision", "draft", "pages")}}


@router.put("/{document_id}", dependencies=mutations)
def save_book(order_id: OrderId, document_id: DocumentId, payload: BookDraft, request: Request):
    db, _ = get_order(request, order_id)
    data = {"draft": payload.draft, "pages": payload.pages, "updated_at": datetime.now(timezone.utc)}
    if len(BSON.encode(data)) > 8 * 1024 * 1024:
        raise HTTPException(413, "This draft is too large to save.")
    result = db.order_chat_books.update_one(
        {"_id": document_key(order_id, document_id), "revision": payload.revision, "deleting": {"$ne": True}},
        {"$set": data, "$inc": {"revision": 1}},
    )
    if not result.matched_count:
        raise HTTPException(409, "This book was edited in another tab. Copy any unsaved edits before reloading.")
    return {"revision": payload.revision + 1}


@router.delete("/{document_id}", status_code=204, dependencies=mutations)
def delete_book(order_id: OrderId, document_id: DocumentId, request: Request):
    db, _ = get_order(request, order_id)
    key = document_key(order_id, document_id)
    books = db.order_chat_books
    if not books.update_one({"_id": key}, {"$set": {"deleting": True}}).matched_count:
        return Response(status_code=204)

    assets = db.order_chat_book_assets
    match = {"_id": {"$regex": "^" + re.escape(key) + r":[0-9a-f-]{36}$"}}
    storage = r2_config()
    if storage is None and assets.find_one({**match, "r2_key": {"$exists": True}}, {"_id": 1}):
        raise HTTPException(503, "Private file storage is unavailable. Retry deletion later.")
    if storage:
        client, bucket = storage
        prefix = f"chat-books/{order_id}/{document_id}/"
        try:
            for page in client.get_paginator("list_objects_v2").paginate(Bucket=bucket, Prefix=prefix):
                objects = [{"Key": row["Key"]} for row in page.get("Contents", [])]
                if objects and client.delete_objects(Bucket=bucket, Delete={"Objects": objects}).get("Errors"):
                    raise HTTPException(502, "Some chat book files could not be deleted. Retry deletion.")
        except (BotoCoreError, ClientError) as error:
            raise HTTPException(502, "Could not delete chat book files. Retry deletion.") from error

    assets.delete_many(match)
    books.delete_one({"_id": key, "deleting": True})
    return Response(status_code=204)


@router.put("/{document_id}/assets/{asset_id}", status_code=204, dependencies=mutations)
async def save_asset(order_id: OrderId, document_id: DocumentId, asset_id: AssetId, request: Request):
    db, _ = await run_in_threadpool(get_order, request, order_id)
    await run_in_threadpool(lookup_document, db, order_id, document_id, {"_id": 1})
    data, content_type = await read_image(request)
    reference = await run_in_threadpool(store_asset, order_id, document_id, asset_id, data, content_type)
    asset_match = {"_id": f"{document_key(order_id, document_id)}:{asset_id}"}
    await run_in_threadpool(
        db.order_chat_book_assets.update_one,
        asset_match,
        {"$set": reference, "$unset": {"data": ""}},
        upsert=True,
    )
    try:
        await run_in_threadpool(lookup_document, db, order_id, document_id, {"_id": 1})
    except HTTPException:
        await run_in_threadpool(remove_r2_file, reference["r2_key"])
        await run_in_threadpool(db.order_chat_book_assets.delete_one, {**asset_match, "r2_key": reference["r2_key"]})
        raise
    return Response(status_code=204)


@router.get("/{document_id}/assets/{asset_id}")
def read_asset(order_id: OrderId, document_id: DocumentId, asset_id: AssetId, request: Request):
    db = request.app.state.db
    lookup_document(db, order_id, document_id, {"_id": 1})
    asset = db.order_chat_book_assets.find_one({"_id": f"{document_key(order_id, document_id)}:{asset_id}"})
    if not asset:
        raise HTTPException(404, "Chat book image unavailable.")
    headers = {"X-Content-Type-Options": "nosniff"}
    if "r2_key" not in asset:
        return Response(content=asset["data"], media_type=asset["content_type"], headers=headers)

    client, bucket = require_r2()
    try:
        stored = client.get_object(Bucket=bucket, Key=asset["r2_key"])
    except ClientError as error:
        if error.response["Error"]["Code"] in {"NoSuchKey", "404"}:
            raise HTTPException(404, "Chat book image unavailable.") from error
        raise HTTPException(502, "Could not read the chat book asset from private storage.") from error
    except BotoCoreError as error:
        raise HTTPException(502, "Could not read the chat book asset from private storage.") from error

    def chunks():
        with closing(stored["Body"]) as body:
            yield from body.iter_chunks(chunk_size=64 * 1024)

    headers["Content-Length"] = str(stored["ContentLength"])
    return StreamingResponse(chunks(), media_type=asset["content_type"], headers=headers)
