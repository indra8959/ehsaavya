"""Order tracking and a local operator command for updating milestones."""

import argparse
import os
import re
from datetime import datetime, timezone
from urllib.parse import urlsplit

from dotenv import load_dotenv
from pymongo import MongoClient

MILESTONES = {
    "confirmed": "Order confirmed",
    "story_received": "Story received",
    "writing": "Writing your novel",
    "in_review": "Ready for your review",
    "printing": "Printing",
    "shipped": "Dispatched",
    "delivered": "Delivered",
}
STEP_INDEX = {stage: index for index, stage in enumerate(MILESTONES)}


def utc_date(value):
    # PyMongo returns naive UTC datetimes by default.
    return value.replace(tzinfo=timezone.utc) if value is not None and value.tzinfo is None else value


def tracking_view(order):
    paid = order["status"] == "paid"
    fulfillment = order.get("fulfillment", {}) if paid else {}
    current = fulfillment.get("stage", "confirmed") if paid else None
    reached = STEP_INDEX.get(current, -1)
    dates = fulfillment.get("dates", {})
    return {
        "current": current,
        "steps": [
            {
                "label": label,
                "state": "current" if reached == index else "complete" if reached > index else "upcoming",
                "date": utc_date(order.get("paid_at") if stage == "confirmed" and paid else dates.get(stage)),
            }
            for index, (stage, label) in enumerate(MILESTONES.items())
        ],
        "shipment": fulfillment.get("shipment"),
    }


def update_tracking(orders, order_id, stage, shipment=None):
    record = orders.find_one({"_id": order_id}, {"status": 1, "fulfillment.stage": 1, "cancellation.status": 1})
    if not record or record["status"] != "paid":
        raise ValueError("Only a paid order can be updated.")
    if record.get("cancellation", {}).get("status") == "approved":
        raise ValueError("Tracking cannot be updated for a cancelled order.")
    if stage not in STEP_INDEX:
        raise ValueError("Unknown tracking stage.")
    saved_stage = record.get("fulfillment", {}).get("stage")
    current = saved_stage or "confirmed"
    if STEP_INDEX[stage] < STEP_INDEX[current]:
        raise ValueError("Tracking cannot move to an earlier milestone.")
    if shipment and STEP_INDEX[stage] < STEP_INDEX["shipped"]:
        raise ValueError("Courier information can be added once the order is dispatched.")

    now = datetime.now(timezone.utc)
    fields = {"fulfillment.stage": stage}
    if stage != current:
        fields[f"fulfillment.dates.{stage}"] = now
    if shipment is not None:
        fields["fulfillment.shipment"] = shipment
    selector = {"_id": order_id, "status": "paid", "fulfillment.stage": saved_stage, "cancellation.status": {"$ne": "approved"}}
    if orders.update_one(selector, {"$set": fields}).matched_count != 1:
        raise ValueError("Tracking changed during the update. Try again.")


def main():
    parser = argparse.ArgumentParser(description="Update a paid order's tracking status.")
    parser.add_argument("order_id")
    parser.add_argument("stage", choices=tuple(MILESTONES)[1:])
    parser.add_argument("--carrier")
    parser.add_argument("--tracking-number")
    parser.add_argument("--tracking-url")
    args = parser.parse_args()
    if not re.fullmatch(r"order_[A-Za-z0-9]+", args.order_id):
        parser.error("Enter a valid Razorpay order reference.")
    shipment = None
    if any((args.carrier, args.tracking_number, args.tracking_url)):
        if not args.carrier or not args.tracking_number:
            parser.error("Provide both --carrier and --tracking-number.")
        if args.tracking_url:
            url = urlsplit(args.tracking_url)
            if url.scheme != "https" or not url.hostname or url.username or url.password:
                parser.error("Use the courier's public HTTPS tracking URL.")
        shipment = {"carrier": args.carrier, "number": args.tracking_number, "url": args.tracking_url}
    load_dotenv()
    with MongoClient(os.environ["MONGODB_URI"], serverSelectionTimeoutMS=5000) as client:
        orders = client[os.getenv("MONGODB_DATABASE", "once_upon_you")].checkout_orders
        try:
            update_tracking(orders, args.order_id, args.stage, shipment)
        except ValueError as error:
            parser.error(str(error))
    print("Tracking updated.")


if __name__ == "__main__":
    main()
