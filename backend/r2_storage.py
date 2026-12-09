"""Private Cloudflare R2 storage for customization attachments."""

import os
import re
from functools import lru_cache
from urllib.parse import quote

import boto3
from anyio import CancelScope
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from fastapi import HTTPException
from starlette.concurrency import run_in_threadpool

PART_SIZE = 16 * 1024 * 1024


@lru_cache(maxsize=1)
def r2_config():
    account, bucket, key, secret = (os.getenv(name) for name in (
        "R2_ACCOUNT_ID", "R2_BUCKET", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY",
    ))
    if not any((account, bucket, key, secret)):
        return None
    if not all((account, bucket, key, secret)) or not re.fullmatch(r"[a-f0-9]{32}", account):
        raise HTTPException(503, "Private file storage is not fully configured.")
    client = boto3.client(
        "s3", endpoint_url=f"https://{account}.r2.cloudflarestorage.com",
        aws_access_key_id=key, aws_secret_access_key=secret, region_name="auto",
        config=Config(signature_version="s3v4", request_checksum_calculation="when_required",
                      response_checksum_validation="when_required", connect_timeout=8, read_timeout=60),
    )
    return client, bucket


def require_r2():
    storage = r2_config()
    if storage is None:
        raise HTTPException(503, "Private file storage is unavailable.")
    return storage


async def upload_to_r2(storage, key, stream, *, content_type="application/octet-stream"):
    client, bucket = storage
    target = {"Bucket": bucket, "Key": key}
    upload_id = None
    parts = []
    buffer = bytearray()
    size = 0

    async def send_part():
        body = bytes(buffer)
        buffer.clear()
        result = await run_in_threadpool(
            client.upload_part, **target, UploadId=upload_id, PartNumber=len(parts) + 1, Body=body,
        )
        parts.append({"PartNumber": len(parts) + 1, "ETag": result["ETag"]})

    try:
        async for chunk in stream:
            size += len(chunk)
            remaining = memoryview(chunk)
            while remaining:
                count = min(PART_SIZE - len(buffer), len(remaining))
                buffer.extend(remaining[:count])
                remaining = remaining[count:]
                if len(buffer) == PART_SIZE:
                    if upload_id is None:
                        result = await run_in_threadpool(
                            client.create_multipart_upload, **target, ContentType=content_type,
                        )
                        upload_id = result["UploadId"]
                    await send_part()
        if not size:
            raise HTTPException(400, "This file is empty.")
        if upload_id is None:
            await run_in_threadpool(client.put_object, **target, Body=bytes(buffer), ContentType=content_type)
        else:
            if buffer:
                await send_part()
            await run_in_threadpool(
                client.complete_multipart_upload, **target, UploadId=upload_id, MultipartUpload={"Parts": parts},
            )
    except BaseException as error:
        if upload_id is not None:
            with CancelScope(shield=True):
                try:
                    await run_in_threadpool(client.abort_multipart_upload, **target, UploadId=upload_id)
                except (BotoCoreError, ClientError):
                    pass  # The bucket lifecycle can remove unfinished uploads.
        if isinstance(error, (BotoCoreError, ClientError)):
            raise HTTPException(502, "Could not save the file to private storage. Please try again.") from error
        raise
    return size


def remove_r2_file(key):
    client, bucket = require_r2()
    try:
        client.delete_object(Bucket=bucket, Key=key)
    except (BotoCoreError, ClientError) as error:
        raise HTTPException(502, "Could not remove the file from private storage.") from error


def signed_download(key, filename):
    client, bucket = require_r2()
    return client.generate_presigned_url("get_object", Params={
        "Bucket": bucket, "Key": key,
        "ResponseContentDisposition": f"attachment; filename*=UTF-8''{quote(filename, safe='')}",
    }, ExpiresIn=300)
