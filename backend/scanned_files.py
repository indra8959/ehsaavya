"""Scanned images attached to store orders, with opt-in sharing."""

import secrets
from datetime import datetime, timezone
from hashlib import sha256
from typing import Annotated
from pathlib import PurePath
from urllib.parse import quote, unquote

from anyio import CancelScope
from botocore.exceptions import BotoCoreError, ClientError
from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field, StringConstraints
from pymongo import ReturnDocument
from starlette.concurrency import run_in_threadpool

from .admin import OrderId, get_order, require_admin, require_origin
from .qr_images import ImageId, photo_page_redirect, photo_page_url, qr_origin
from .r2_storage import require_r2, upload_to_r2

router = APIRouter(
    prefix="/api/admin/orders/{order_id}/scanned-files",
    dependencies=[Depends(require_admin)],
)
mutations = [Depends(require_origin)]
share_router = APIRouter(prefix="/api/scanned-images")
PREVIEW_TYPES = {
    ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
    ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif",
    ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime",
    ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4",
    ".ogg": "audio/ogg", ".opus": "audio/ogg", ".pdf": "application/pdf",
}
BINARY_TYPE = "application/octet-stream"


class GalleryRequest(BaseModel):
    fileIds: list[Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{48}$")]] = Field(min_length=2, max_length=100)


def gallery_view(gallery):
    return {
        "id": gallery["_id"],
        "title": gallery["title"],
        "pageNumber": gallery["page_number"],
        "fileIds": gallery["file_ids"],
        "shareUrl": f"{qr_origin()}/gallery/{gallery['_id']}",
    }


def gallery_files(db, order_id, ids):
    records = db.order_scanned_files.find({
        "order_id": order_id, "_id": {"$in": ids}, "shared": True,
        "state": {"$in": ["ready", "locked"]},
    }, {"title": 1, "filename": 1, "content_type": 1, "page_number": 1})
    by_id = {record["_id"]: record for record in records}
    return [by_id[file_id] for file_id in ids if file_id in by_id]


def view(record):
    share_url = None
    if record.get("shared") and record["state"] in {"ready", "locked"}:
        share_url = (photo_page_url("scan", record["_id"]) if is_scan_image(record)
                     else f"{qr_origin()}/api/scanned-images/{record['_id']}")
    return {
        "shareUrl": share_url, "filename": record.get("filename"), "size": record.get("size"),
        "id": record["_id"], "title": record["title"], "pageNumber": record["page_number"],
        "url": record["url"], "locked": record["state"] == "locked",
        "deleting": record["state"] == "deleting", "failed": record["state"] == "failed",
    }


def selector(order_id, image_id):
    return {"_id": image_id, "order_id": order_id}


@router.get("")
def list_scans(order_id: OrderId, request: Request):
    db, _ = get_order(request, order_id)
    scans = db.order_scanned_files
    records = scans.find(
        {"order_id": order_id, "state": {"$in": ["ready", "locked", "deleting", "failed"]}},
    ).sort([("page_number", 1), ("_id", 1)])
    files = []
    for record in records:
        if "size" not in record and record["state"] in {"ready", "locked"}:
            try:
                client, bucket = require_r2()
                size = client.head_object(Bucket=bucket, Key=record["r2_key"])["ContentLength"]
            except (BotoCoreError, ClientError, HTTPException):
                pass
            else:
                scans.update_one({"_id": record["_id"], "size": {"$exists": False}}, {"$set": {"size": size}})
                record["size"] = size
        files.append(view(record))
    galleries = db.order_scan_galleries.find({"order_id": order_id}).sort("created_at", -1)
    return {"files": files, "galleries": [gallery_view(gallery) for gallery in galleries]}


@router.post("/galleries", status_code=201, dependencies=mutations)
def create_gallery(order_id: OrderId, payload: GalleryRequest, request: Request):
    db, _ = get_order(request, order_id)
    ids = payload.fileIds
    if len(set(ids)) != len(ids):
        raise HTTPException(422, "Choose different files for the gallery.")
    records = gallery_files(db, order_id, ids)
    if len(records) != len(ids):
        raise HTTPException(409, "One or more files are unavailable for sharing in this order.")
    gallery_id = sha256(f"{order_id}:{','.join(ids)}".encode()).hexdigest()[:48]
    first = records[0]
    gallery = db.order_scan_galleries.find_one_and_update(
        {"_id": gallery_id},
        {"$setOnInsert": {
            "order_id": order_id, "file_ids": ids, "title": first["title"],
            "page_number": first["page_number"], "created_at": datetime.now(timezone.utc),
        }},
        upsert=True, return_document=ReturnDocument.AFTER,
    )
    return gallery_view(gallery)


@share_router.get("/gallery/{gallery_id}")
def open_gallery(gallery_id: ImageId, request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Robots-Tag"] = "noindex"
    db = request.app.state.db
    gallery = db.order_scan_galleries.find_one({"_id": gallery_id})
    if not gallery:
        raise HTTPException(404, "Gallery not found.")
    records = gallery_files(db, gallery["order_id"], gallery["file_ids"])
    return {"title": gallery["title"], "files": [
        {
            "id": record["_id"], "name": record.get("filename") or record["title"],
            "contentType": record.get("content_type", "image/*"),
            "url": f"/api/scanned-images/{record['_id']}",
        }
        for record in records
    ]}


@router.post("", status_code=201, dependencies=mutations)
async def upload_scan(
    order_id: OrderId, request: Request,
    x_scan_title: Annotated[str, Header(max_length=2000)],
    x_scan_page: Annotated[int, Header(ge=1, le=100000)],
    x_scan_filename: Annotated[str, Header(max_length=3000)],
):
    title = unquote(x_scan_title).strip()
    if not title or len(title) > 150 or any(ord(char) < 32 for char in title):
        raise HTTPException(422, "Enter a title of 1–150 characters.")
    db, _ = await run_in_threadpool(get_order, request, order_id)
    filename = unquote(x_scan_filename).strip()
    if not filename or len(filename) > 255 or any(char in "/\\" or ord(char) < 32 for char in filename):
        raise HTTPException(422, "Choose a file with a valid filename of up to 255 characters.")
    content_type = PREVIEW_TYPES.get(PurePath(filename).suffix.lower(), BINARY_TYPE)
    storage = require_r2()
    image_id = secrets.token_hex(24)
    key = f"order-scans/{order_id}/{image_id}"
    record = {
        **selector(order_id, image_id),
        "title": title, "page_number": x_scan_page, "r2_key": key,
        "filename": filename, "content_type": content_type,
        "url": f"/api/admin/orders/{order_id}/scanned-files/{image_id}/image",
        "state": "uploading", "created_at": datetime.now(timezone.utc),
    }
    scans = db.order_scanned_files
    await run_in_threadpool(scans.insert_one, record)
    try:
        size = await upload_to_r2(storage, key, request.stream(), content_type=content_type)
    except BaseException:
        with CancelScope(shield=True):
            await run_in_threadpool(scans.update_one, selector(order_id, image_id), {"$set": {"state": "failed"}})
        raise
    ready = {"state": "ready", "shared": True, "size": size}
    await run_in_threadpool(scans.update_one, selector(order_id, image_id), {"$set": ready})
    return view({**record, **ready})


@router.get("/{image_id}/image")
def open_scan(order_id: OrderId, image_id: ImageId, request: Request):
    record = request.app.state.db.order_scanned_files.find_one({
        **selector(order_id, image_id), "state": {"$in": ["ready", "locked"]},
    })
    if not record:
        raise HTTPException(404, "Scanned file not found.")
    return redirect_scan(record)


@router.post("/{image_id}/share", dependencies=mutations)
def share_scan(order_id: OrderId, image_id: ImageId, request: Request):
    record = request.app.state.db.order_scanned_files.find_one_and_update(
        {**selector(order_id, image_id), "state": {"$in": ["ready", "locked"]}},
        {"$set": {"shared": True}},
        return_document=ReturnDocument.AFTER,
    )
    if not record:
        raise HTTPException(404, "Scanned file not found.")
    return view(record)


@share_router.get("/{image_id}")
def open_shared_scan(image_id: ImageId, request: Request):
    record = request.app.state.db.order_scanned_files.find_one({
        "_id": image_id, "shared": True, "state": {"$in": ["ready", "locked"]},
    })
    if not record:
        raise HTTPException(404, "Shared file not found.")
    if is_scan_image(record):
        page = photo_page_redirect(request, "scan", image_id)
        if page:
            return page
    response = redirect_scan(record)
    response.headers["Vary"] = "Accept"
    return response


def is_scan_image(record):
    return record.get("content_type", "image/*").startswith("image/")


def redirect_scan(record):
    client, bucket = require_r2()
    params = {"Bucket": bucket, "Key": record["r2_key"]}
    if record.get("filename"):
        content_type = record.get("content_type", BINARY_TYPE)
        disposition = "inline" if content_type in PREVIEW_TYPES.values() else "attachment"
        params["ResponseContentType"] = content_type
        params["ResponseContentDisposition"] = f"{disposition}; filename*=UTF-8''{quote(record['filename'], safe='')}"
    url = client.generate_presigned_url("get_object", Params=params, ExpiresIn=300)
    return RedirectResponse(url, status_code=302, headers={
        "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
    })


@router.post("/{image_id}/lock", dependencies=mutations)
def lock_scan(order_id: OrderId, image_id: ImageId, request: Request):
    scans = request.app.state.db.order_scanned_files
    record = scans.find_one_and_update(
        {**selector(order_id, image_id), "state": {"$in": ["ready", "locked"]}},
        {"$set": {"state": "locked"}},
        return_document=ReturnDocument.AFTER,
    )
    if not record:
        raise HTTPException(409, "This file is unavailable or deletion has already started.")
    return view(record)


@router.delete("/{image_id}", status_code=204, dependencies=mutations)
def delete_scan(order_id: OrderId, image_id: ImageId, request: Request):
    scans = request.app.state.db.order_scanned_files
    match = selector(order_id, image_id)
    record = scans.find_one_and_update(
        {**match, "state": {"$in": ["ready", "deleting", "failed"]}},
        {"$set": {"state": "deleting"}},
        return_document=ReturnDocument.AFTER,
    )
    if not record:
        if scans.find_one(match, {"_id": 1}):
            raise HTTPException(409, "This file is locked or still uploading.")
        return Response(status_code=204)

    client, bucket = require_r2()
    try:
        client.delete_object(Bucket=bucket, Key=record["r2_key"])
    except (BotoCoreError, ClientError) as error:
        raise HTTPException(502, "R2 deletion did not finish. Use Retry delete.") from error
    scans.delete_one({**match, "state": "deleting"})
    return Response(status_code=204)
