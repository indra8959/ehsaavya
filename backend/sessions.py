from datetime import datetime, timezone
from hashlib import sha256

SESSION_COOKIE = "once_upon_you_session"


def session_key(token: str) -> str:
    return sha256(token.encode()).hexdigest()


def active_profile(db, token: str | None):
    if token:
        entry = db.sessions.find_one({
            "_id": session_key(token),
            "expires_at": {"$gt": datetime.now(timezone.utc)},
        })
        if entry:
            return db.users.find_one({"_id": entry["user_id"]})
    return None
