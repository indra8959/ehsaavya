"""Provision an administrator with an interactive, hidden password prompt."""

import argparse
import os
import re
from datetime import datetime, timezone
from getpass import getpass

from dotenv import load_dotenv
from pymongo import MongoClient
from pymongo.errors import DuplicateKeyError

from .admin import ADMIN_ID_PATTERN
from .email_auth import password_hasher


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("admin_id")
    args = parser.parse_args()
    admin_id = args.admin_id.strip().lower()
    if not re.fullmatch(ADMIN_ID_PATTERN, admin_id):
        parser.error("Use 3–64 letters, digits, dots, underscores or hyphens.")
    password = getpass("Admin password (at least 12 characters): ")
    if not 12 <= len(password) <= 128 or password != getpass("Confirm password: "):
        parser.error("Passwords must match and be 12–128 characters long.")

    load_dotenv()
    with MongoClient(os.environ["MONGODB_URI"], serverSelectionTimeoutMS=5000) as client:
        db = client[os.getenv("MONGODB_DATABASE", "once_upon_you")]
        db.admin_sessions.create_index("expires_at", expireAfterSeconds=0)
        db.admin_login_attempts.create_index("expires_at", expireAfterSeconds=0)
        try:
            db.admin_accounts.insert_one({
                "_id": admin_id, "password_hash": password_hasher.hash(password),
                "enabled": True, "created_at": datetime.now(timezone.utc),
            })
        except DuplicateKeyError:
            parser.error("That administrator already exists.")
    print(f"Administrator created: {admin_id}")


if __name__ == "__main__":
    main()
