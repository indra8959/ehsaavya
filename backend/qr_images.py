"""Store shareable QR images in R2 while keeping the bucket private."""

import os
import secrets
from typing import Annotated

from botocore.exceptions import BotoCoreError, ClientError
from fastapi import APIRouter, Depends, HTTPException, Path, Request
from fastapi.responses import RedirectResponse
from starlette.concurrency import run_in_threadpool

from .admin import require_admin, require_origin
from .r2_storage import require_r2

router = APIRouter()
MAX_BYTES = 10 * 1024 * 1024
ImageId = Annotated[str, Path(pattern=r"^[a-f0-9]{48}$")]


def image_type(data):
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return "image/webp"
    raise HTTPException(415, "Choose a JPG, PNG, WebP or GIF image.")


async def read_image(request):
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > MAX_BYTES:
            raise HTTPException(413, "The image must be 10 MB or smaller.")
        data.extend(chunk)
    return bytes(data), image_type(data)


def qr_origin():
    origin = os.getenv("QR_PUBLIC_ORIGIN") or os.getenv("APP_ORIGIN", "http://127.0.0.1:5173")
    return origin.rstrip("/")


def photo_page_url(source, image_id):
    return f"{qr_origin()}/photo/{source}/{image_id}"


def photo_page_redirect(request, source, image_id):
    if "text/html" in request.headers.get("accept", "").lower():
        return RedirectResponse(photo_page_url(source, image_id), status_code=302, headers={
            "Cache-Control": "no-store", "Vary": "Accept",
        })


@router.post("/api/admin/qr-images", status_code=201, dependencies=[Depends(require_admin), Depends(require_origin)])
async def upload_qr_image(request: Request):
    client, bucket = require_r2()
    data, content_type = await read_image(request)
    image_id = secrets.token_hex(24)
    try:
        await run_in_threadpool(
            client.put_object, Bucket=bucket, Key=f"qr-images/{image_id}",
            Body=data, ContentType=content_type, ContentDisposition="inline",
        )
    except (BotoCoreError, ClientError) as error:
        raise HTTPException(502, "R2 could not save the image. Check the storage configuration.") from error
    return {"url": photo_page_url("qr", image_id)}


@router.get("/api/qr-images/{image_id}")
def open_qr_image(image_id: ImageId, request: Request):
    page = photo_page_redirect(request, "qr", image_id)
    if page:
        return page
    client, bucket = require_r2()
    url = client.generate_presigned_url(
        "get_object", Params={"Bucket": bucket, "Key": f"qr-images/{image_id}"}, ExpiresIn=300,
    )
    return RedirectResponse(url, status_code=302, headers={
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer", "Vary": "Accept",
    })
