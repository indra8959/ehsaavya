"""Insert the initial storefront products without overwriting saved catalog edits."""

import json
import os
from pathlib import Path

from dotenv import load_dotenv
from pymongo import MongoClient


def main():
    load_dotenv(".env")
    products = json.loads((Path(__file__).resolve().parents[1] / "shared/catalog.json").read_text())
    with MongoClient(os.environ["MONGODB_URI"], serverSelectionTimeoutMS=5000) as client:
        collection = client[os.getenv("MONGODB_DATABASE", "once_upon_you")].products
        created = 0
        for product in products:
            product_id = product.pop("id")
            result = collection.update_one({"_id": product_id}, {"$setOnInsert": product}, upsert=True)
            created += result.upserted_id is not None
    print(f"Catalog ready: {created} products added, {len(products) - created} already present.")


if __name__ == "__main__":
    main()
