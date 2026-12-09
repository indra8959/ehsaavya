"""Public product catalog backed by MongoDB."""

import os
import re

from fastapi import APIRouter, Request, Response

router = APIRouter(prefix="/api/catalog")
PUBLIC_FIELDS = {name: 1 for name in (
    "title", "category", "description", "image", "example", "format",
    "variants", "features", "timeline", "questions", "moments", "delivery", "howItWorks",
)}


@router.get("")
def list_products(request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    rows = request.app.state.db.products.find({"active": True}, PUBLIC_FIELDS).sort([("position", 1), ("_id", 1)])
    return {"country": visitor_country(request), "inrPerUsd": inr_per_usd(),
            "products": [{"id": row.pop("_id"), **row} for row in rows]}


def visitor_country(request):
    country = request.headers.get("cf-ipcountry", "").upper()
    return country if re.fullmatch(r"[A-Z]{2}", country) and country not in {"XX", "ZZ"} else None


def inr_per_usd():
    try:
        rate = int(os.getenv("INR_PER_USD") or os.getenv("VITE_INR_PER_USD", "90"))
    except ValueError:
        return 90
    return rate if 1 <= rate <= 1000 else 90


def effective_price(edition):
    regular, offer = edition.get("price"), edition.get("offerPrice")
    if type(regular) is not int or regular <= 0:
        return None
    return offer if type(offer) is int and 0 < offer < regular else regular



def regional_prices(edition, currency, rate):
    payable = effective_price(edition)
    if payable is None:
        return None
    regular = edition["price"]
    if currency == "INR":
        return regular * 100, payable * 100
    usd_regular = edition.get("usdPriceCents")
    if type(usd_regular) is int and usd_regular > 0:
        usd_offer = edition.get("usdOfferCents")
        return usd_regular, usd_offer if type(usd_offer) is int and 0 < usd_offer < usd_regular else usd_regular
    # Existing products use the configured conversion until a USD price is set.
    return (regular * 100 + rate // 2) // rate, (payable * 100 + rate // 2) // rate
