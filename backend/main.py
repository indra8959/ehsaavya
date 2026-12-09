"""Local authentication API for Ehsaavya."""

import hmac
import os
import secrets
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from typing import Annotated

from dotenv import load_dotenv
from fastapi import Cookie, FastAPI, HTTPException, Request, Response
from google.auth import exceptions
from google.auth.transport.requests import Request as GoogleRequest
from google.oauth2 import id_token
from pydantic import BaseModel, BeforeValidator, EmailStr, Field, StringConstraints
from pymongo import MongoClient, ReturnDocument
from pymongo.errors import DuplicateKeyError, PyMongoError

from .checkout import router as checkout_router
from .catalog import router as catalog_router
from .admin import router as admin_router
from .analytics import router as analytics_router
from .chat_books import router as chat_books_router
from .qr_images import router as qr_images_router
from .scanned_files import router as scanned_files_router, share_router as scanned_share_router
from .email_auth import password_hasher, password_matches, send_reset_code, send_signup_code

from .sessions import SESSION_COOKIE, active_profile, session_key

load_dotenv()

CLIENT_ID = os.environ.get(
    "GOOGLE_CLIENT_ID",
    "867609620557-uu3f1v6p5ou6mqqk1c97al6fenu8ost8.apps.googleusercontent.com",
)
APP_ORIGIN = os.environ.get("APP_ORIGIN", "http://127.0.0.1:5173")
SESSION_SECONDS = 365 * 24 * 60 * 60
@asynccontextmanager
async def lifespan(app: FastAPI):
    client = MongoClient(os.environ["MONGODB_URI"], serverSelectionTimeoutMS=5000)
    app.state.db = client[os.getenv("MONGODB_DATABASE", "once_upon_you")]
    try:
        yield
    finally:
        client.close()


app = FastAPI(title="Ehsaavya API", lifespan=lifespan)
app.include_router(checkout_router)
app.include_router(catalog_router)
app.include_router(admin_router)
app.include_router(analytics_router)
app.include_router(chat_books_router)
app.include_router(qr_images_router)
app.include_router(scanned_files_router)
app.include_router(scanned_share_router)


@app.exception_handler(PyMongoError)
async def database_unavailable(request: Request, error: PyMongoError):
    from fastapi.responses import JSONResponse

    return JSONResponse(
        status_code=503,
        content={"detail": "The database is temporarily unavailable."},
        headers={"Cache-Control": "no-store"},
    )


class GoogleCredential(BaseModel):
    credential: str = Field(min_length=1, max_length=16_384)


class User(BaseModel):
    id: str
    name: str
    email: str
    mobile: str | None = None


class EmailLogin(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


def normalize_mobile(value: str) -> str:
    if isinstance(value, str):
        value = value.strip()
        if len(value) == 10 and value.isascii() and value.isdecimal():
            return f"+91{value}"
    return value


Mobile = Annotated[
    str, StringConstraints(pattern=r"^\+[1-9][0-9]{7,14}$"), BeforeValidator(normalize_mobile),
]


class EmailSignup(EmailLogin):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    password: str = Field(min_length=8, max_length=128)
    mobile: Mobile


class EmailAddress(BaseModel):
    email: EmailStr


class Verification(EmailAddress):
    challenge: str = Field(pattern=r"^[a-f0-9]{48}$")


class SignupCode(Verification):
    code: str = Field(pattern=r"^[0-9]{6}$")


class PasswordResetCode(SignupCode):
    password: str = Field(min_length=8, max_length=128)


class MobileNumber(BaseModel):
    mobile: Mobile


def public_user(profile: dict) -> User:
    return User(id=profile["_id"], name=profile["name"], email=profile["email"], mobile=profile.get("mobile"))


def otp_digest(challenge: str, code: str) -> str:
    key = os.environ.get("OTP_SIGNING_KEY")
    if not key:
        raise HTTPException(503, "Email verification is not configured.")
    return hmac.new(key.encode(), f"{challenge}:{code}".encode(), sha256).hexdigest()


def require_app_origin(request: Request) -> None:
    additional = os.getenv("APP_ALLOWED_ORIGINS", "").split(",")
    allowed = {APP_ORIGIN, *(origin.strip() for origin in additional if origin.strip())}
    if request.headers.get("origin") not in allowed:
        raise HTTPException(403, "Sign-in must start on the local app.")


@app.middleware("http")
async def prevent_auth_caching(request: Request, call_next):
    response = await call_next(request)
    if request.url.path.startswith(("/api/auth/", "/api/admin/")):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/api/auth/session")
def session(request: Request, once_upon_you_session: str | None = Cookie(default=None)):
    profile = active_profile(request.app.state.db, once_upon_you_session)
    return {"clientId": CLIENT_ID, "user": public_user(profile) if profile else None}


@app.post("/api/auth/google")
def sign_in(
    payload: GoogleCredential,
    request: Request,
    response: Response,
    once_upon_you_session: str | None = Cookie(default=None),
):
    require_app_origin(request)
    if payload.credential.count(".") != 2:
        raise HTTPException(400, "A Google sign-in token is required.")
    try:
        profile = id_token.verify_oauth2_token(payload.credential, GoogleRequest(), CLIENT_ID)
    except exceptions.TransportError as error:
        raise HTTPException(503, "Google verification is temporarily unavailable.") from error
    except (ValueError, exceptions.GoogleAuthError) as error:
        raise HTTPException(401, "Google sign-in could not be verified.") from error

    if not profile.get("sub") or not profile.get("email") or profile.get("email_verified") is not True:
        raise HTTPException(401, "Google did not return a verified account.")

    db = request.app.state.db
    db.users.update_one(
        {"_id": profile["sub"]},
        {"$set": {"name": profile.get("name") or profile["email"], "email": profile["email"]}},
        upsert=True,
    )
    user = public_user(db.users.find_one({"_id": profile["sub"]}))
    return create_session(db, response, user, once_upon_you_session)


def create_session(db, response: Response, user: User, previous_token: str | None):
    db.sessions.create_index("expires_at", expireAfterSeconds=0)
    session_id = secrets.token_hex(32)
    db.sessions.insert_one({
        "_id": session_key(session_id),
        "user_id": user.id,
        "expires_at": datetime.now(timezone.utc) + timedelta(seconds=SESSION_SECONDS),
    })
    if previous_token:
        db.sessions.delete_one({"_id": session_key(previous_token)})
    response.set_cookie(
        SESSION_COOKIE, session_id, max_age=SESSION_SECONDS, httponly=True,
        samesite="lax", secure=APP_ORIGIN.startswith("https://"),
    )
    return {"user": user}


@app.post("/api/auth/logout")
def sign_out(
    request: Request,
    response: Response,
    once_upon_you_session: str | None = Cookie(default=None),
):
    require_app_origin(request)
    if once_upon_you_session:
        request.app.state.db.sessions.delete_one({"_id": session_key(once_upon_you_session)})
    response.delete_cookie(
        SESSION_COOKIE, httponly=True, samesite="lax", secure=APP_ORIGIN.startswith("https://"),
    )
    return {"user": None}


def issue_code(collection, selector, fields, send):
    now = datetime.now(timezone.utc)
    challenge = secrets.token_hex(24)
    code = f"{secrets.randbelow(1_000_000):06d}"
    fields = {
        **fields, "challenge": challenge, "digest": otp_digest(challenge, code),
        "attempts": 5, "ready": False,
        "expires_at": now + timedelta(minutes=10),
        "next_send": now + timedelta(seconds=60),
    }
    collection.create_index("expires_at", expireAfterSeconds=0)
    try:
        previous = collection.find_one_and_update(
            {**selector, "next_send": {"$lte": now}},
            {"$set": fields},
            upsert="challenge" not in selector,
            return_document=ReturnDocument.BEFORE,
        )
    except DuplicateKeyError as error:
        raise HTTPException(429, "Please wait a minute before requesting another code.") from error
    if previous is None and "challenge" in selector:
        raise HTTPException(429, "Please wait a minute before requesting another code, or request a fresh code if it expired.")
    try:
        if send is not None:
            send(selector["_id"], code)
    except HTTPException:
        issued = {"_id": selector["_id"], "challenge": challenge}
        if previous is None:
            collection.delete_one(issued)
        else:
            collection.replace_one(issued, previous)
        raise
    collection.update_one(
        {"_id": selector["_id"], "challenge": challenge}, {"$set": {"ready": True}},
    )
    return {"challenge": challenge}


@app.post("/api/auth/signup")
def start_signup(payload: EmailSignup, request: Request):
    require_app_origin(request)
    db = request.app.state.db
    email = payload.email.lower()
    if db.users.find_one({"_id": f"email:{email}"}):
        raise HTTPException(409, "An email account already exists. Please sign in.")
    return issue_code(db.pending_signups, {"_id": email}, {
        "name": payload.name, "password_hash": password_hasher.hash(payload.password), "mobile": payload.mobile,
    }, send_signup_code)


@app.post("/api/auth/signup/resend")
def resend_signup(payload: Verification, request: Request):
    require_app_origin(request)
    return issue_code(request.app.state.db.pending_signups, resend_selector(payload), {}, send_signup_code)


def resend_selector(payload: Verification) -> dict:
    return {
        "_id": payload.email.lower(), "challenge": payload.challenge,
        "expires_at": {"$gt": datetime.now(timezone.utc)}, "ready": True,
    }


def consume_code(collection, payload: SignupCode) -> dict:
    active = {**resend_selector(payload), "attempts": {"$gt": 0}}
    digest = otp_digest(payload.challenge, payload.code)
    pending = collection.find_one_and_delete({**active, "digest": digest})
    if pending is None:
        collection.update_one({**active, "digest": {"$ne": digest}}, {"$inc": {"attempts": -1}})
        raise HTTPException(400, "Code is incorrect, expired, or out of attempts.")
    return pending


@app.post("/api/auth/signup/verify")
def verify_signup(payload: SignupCode, request: Request, response: Response,
                  once_upon_you_session: str | None = Cookie(default=None)):
    require_app_origin(request)
    db = request.app.state.db
    email = payload.email.lower()
    pending = consume_code(db.pending_signups, payload)
    profile = {
        "_id": f"email:{email}", "name": pending.get("name") or email.split("@", 1)[0], "email": email,
        "mobile": pending["mobile"], "password_hash": pending["password_hash"],
    }
    try:
        db.users.insert_one(profile)
    except DuplicateKeyError as error:
        raise HTTPException(409, "An email account already exists. Please sign in.") from error
    return create_session(db, response, public_user(profile), once_upon_you_session)


@app.post("/api/auth/reset")
def start_password_reset(payload: EmailAddress, request: Request):
    require_app_origin(request)
    db = request.app.state.db
    email = payload.email.lower()
    profile = db.users.find_one({"_id": f"email:{email}", "password_hash": {"$exists": True}})
    return issue_code(
        db.pending_password_resets, {"_id": email},
        {"user_id": profile["_id"] if profile else None},
        send_reset_code if profile else None,
    )


@app.post("/api/auth/reset/resend")
def resend_password_reset(payload: Verification, request: Request):
    require_app_origin(request)
    collection = request.app.state.db.pending_password_resets
    selector = resend_selector(payload)
    pending = collection.find_one(selector, {"user_id": 1})
    return issue_code(collection, selector, {}, send_reset_code if pending and pending.get("user_id") else None)


@app.post("/api/auth/reset/verify")
def verify_password_reset(
    payload: PasswordResetCode, request: Request, response: Response,
    once_upon_you_session: str | None = Cookie(default=None),
):
    require_app_origin(request)
    db = request.app.state.db
    pending = consume_code(db.pending_password_resets, payload)
    if not pending.get("user_id"):
        raise HTTPException(400, "Code is incorrect, expired, or out of attempts.")

    profile = db.users.find_one_and_update(
        {"_id": pending["user_id"], "password_hash": {"$exists": True}},
        {"$set": {"password_hash": password_hasher.hash(payload.password)}},
        return_document=ReturnDocument.AFTER,
    )
    if profile is None:
        raise HTTPException(400, "Code is incorrect, expired, or out of attempts.")
    db.sessions.delete_many({"user_id": profile["_id"]})
    return create_session(db, response, public_user(profile), once_upon_you_session)


@app.post("/api/auth/login")
def password_sign_in(payload: EmailLogin, request: Request, response: Response,
                     once_upon_you_session: str | None = Cookie(default=None)):
    require_app_origin(request)
    db = request.app.state.db
    profile = db.users.find_one({"_id": f"email:{payload.email.lower()}"})
    if not profile or not password_matches(profile["password_hash"], payload.password):
        raise HTTPException(401, "Email or password is incorrect.")
    return create_session(db, response, public_user(profile), once_upon_you_session)


@app.post("/api/auth/mobile")
def save_mobile(payload: MobileNumber, request: Request,
                once_upon_you_session: str | None = Cookie(default=None)):
    require_app_origin(request)
    db = request.app.state.db
    profile = active_profile(db, once_upon_you_session)
    if not profile:
        raise HTTPException(401, "Please sign in again.")
    db.users.update_one({"_id": profile["_id"]}, {"$set": {"mobile": payload.mobile}})
    return {"user": public_user({**profile, "mobile": payload.mobile})}
