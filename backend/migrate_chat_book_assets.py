"""Run with python -m backend.migrate_chat_book_assets after deploying R2 reads."""

import os

from dotenv import load_dotenv
from pymongo import MongoClient

from .chat_books import store_asset


def main():
    load_dotenv()
    with MongoClient(os.environ["MONGODB_URI"], serverSelectionTimeoutMS=5000) as client:
        db = client[os.getenv("MONGODB_DATABASE", "once_upon_you")]
        assets = db.order_chat_book_assets
        migrated = 0
        with assets.find({"data": {"$exists": True}}, batch_size=1) as legacy_assets:
            for asset in legacy_assets:
                order_id, *documents, asset_id = asset["_id"].split(":")
                document_id = documents[0] if documents else "original"
                reference = store_asset(order_id, document_id, asset_id, asset["data"], asset["content_type"])
                result = assets.update_one(
                    {"_id": asset["_id"], "data": asset["data"], "content_type": asset["content_type"]},
                    {"$set": reference, "$unset": {"data": ""}},
                )
                migrated += result.modified_count
        print(f"Migrated {migrated} chat book assets.")


if __name__ == "__main__":
    main()
