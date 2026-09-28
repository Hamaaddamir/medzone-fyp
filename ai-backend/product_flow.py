"""
PharmaBot's medicine-finding flow: salt -> brand -> pharmacy.

    "paracetamol"          -> the brands it is sold as, as tappable options
    tap "Panadol"          -> the 3 best pharmacies for it, as tappable cards
    "Panadol" typed        -> straight to the pharmacies, no brand list
    "what is paracetamol
     used for"             -> an answer from the salt dictionary, no list

None of this calls the AI model. Every answer is built from the data files and
the Node backend's own Smart Medicine Ranking (GET /api/medicines/best-deals),
so the numbers on a card are the numbers the checkout will charge.

The message text is fixed per language; the options and cards are structured
data the widget renders as real buttons — deliberately not AI prose.
"""
from __future__ import annotations

import os
from typing import Optional

import httpx

from knowledge_base import knowledge

NODE_API = os.getenv("NODE_API_URL", "http://localhost:5000").rstrip("/")

TEXT = {
    "en": {
        "brands": "Which one would you like?",
        # The brief's exact phrasing names 3; the count is substituted so a
        # medicine stocked by only one or two pharmacies is described truthfully.
        "pharmacies": "Here are the {n} cheapest options near you:",
        "no_stock": "Sorry, {brand} isn't in stock at any pharmacy right now.",
        "no_brands": "I know {salt}, but I don't have a list of brands for it yet. Please ask a pharmacist.",
        "unavailable": "I couldn't check the pharmacies just now. Please try again in a moment.",
    },
    "ur": {
        "brands": "Kaunsi le sakte hain?",
        "pharmacies": "Yeh aap ke qareeb {n} sab se sasti options hain:",
        "no_stock": "Maazrat, {brand} abhi kisi pharmacy par dastiyab nahi hai.",
        "no_brands": "{salt} ke brands ki list abhi mere paas nahi hai. Pharmacist se poochh lein.",
        "unavailable": "Abhi pharmacies check nahi ho sakin. Thori der baad dobara koshish karein.",
    },
}


def _t(lang: str, key: str, **kw) -> str:
    return TEXT.get(lang, TEXT["en"])[key].format(**kw)


# ─── Node backend ────────────────────────────────────────────────────────────

async def _availability(names: list[str]) -> dict[str, int]:
    """Pharmacy count per brand. {} on any failure — the list still shows,
    just without the in-stock ordering."""
    if not names:
        return {}
    try:
        async with httpx.AsyncClient(timeout=4.0) as client:
            res = await client.get(f"{NODE_API}/api/medicines/availability",
                                   params={"names": ",".join(names)})
            if res.status_code == 200:
                data = res.json().get("data") or {}
                return {k: int(v or 0) for k, v in data.items()}
    except (httpx.HTTPError, ValueError):
        pass
    return {}


async def _best_deals(brand: str, coords: Optional[dict], limit: int = 3) -> Optional[list[dict]]:
    """The existing Smart Medicine Ranking, for exactly this brand, in stock.
    None when the backend could not be reached (as opposed to [] = nobody
    stocks it), so the two can be worded differently."""
    params = {"q": brand, "exact": "true", "inStockOnly": "true", "limit": str(limit)}
    if coords:
        params["lat"] = str(coords["lat"])
        params["lon"] = str(coords["lon"])
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            res = await client.get(f"{NODE_API}/api/medicines/best-deals", params=params)
            if res.status_code != 200:
                return None
            return res.json().get("results") or []
    except (httpx.HTTPError, ValueError):
        return None


# ─── Steps ───────────────────────────────────────────────────────────────────

async def _brand_list(salt: str, lang: str) -> tuple[dict, dict]:
    brands = knowledge.brands_for(salt)
    if not brands:
        return ({"reply": _t(lang, "no_brands", salt=salt), "type": "SALT_NO_BRANDS",
                 "language": lang, "stage": "idle"},
                {"stage": "idle", "matchedSalt": None, "brandOptions": None, "chosenBrand": None})

    stock = await _availability(brands)
    # Brands a customer can actually buy first, most widely stocked first;
    # the file's own order is kept within each group. Nothing is hidden — a
    # brand nobody stocks is still offered, just last and marked.
    ordered = sorted(
        enumerate(brands),
        key=lambda ib: (0 if stock.get(ib[1], 0) > 0 else 1, -stock.get(ib[1], 0), ib[0]),
    ) if stock else list(enumerate(brands))
    options = [
        {"label": b, "value": b, "available": (stock.get(b, 0) > 0) if stock else None}
        for _, b in ordered
    ]
    response = {
        "reply": _t(lang, "brands"),
        "type": "BRAND_OPTIONS",
        "options": options,
        "language": lang,
        "stage": "awaiting_brand_choice",
    }
    state = {"stage": "awaiting_brand_choice", "matchedSalt": salt,
             "brandOptions": [o["value"] for o in options], "chosenBrand": None}
    return response, state


async def _pharmacy_list(brand: str, salt: Optional[str], lang: str, coords: Optional[dict]) -> tuple[dict, dict]:
    deals = await _best_deals(brand, coords, limit=3)
    idle = {"stage": "idle", "matchedSalt": None, "brandOptions": None, "chosenBrand": None}

    if deals is None:
        return ({"reply": _t(lang, "unavailable"), "type": "PHARMACY_UNAVAILABLE",
                 "language": lang, "stage": "idle"}, idle)
    if not deals:
        return ({"reply": _t(lang, "no_stock", brand=brand), "type": "NO_STOCK",
                 "language": lang, "stage": "idle"}, idle)

    pharmacies = [{
        "pharmacyId": d.get("pharmacyId"),
        "medicineId": d.get("medicineId"),
        "pharmacyName": d.get("pharmacyName") or "Pharmacy",
        "medicineName": d.get("medicineName") or brand,
        "price": d.get("price"),
        "distanceKm": d.get("distanceKm"),
        "prescriptionRequired": bool(d.get("prescriptionRequired")),
    } for d in deals]

    response = {
        "reply": _t(lang, "pharmacies", n=len(pharmacies)),
        "type": "PHARMACY_OPTIONS",
        "pharmacies": pharmacies,
        "hasLocation": bool(coords),
        "language": lang,
        "stage": "awaiting_pharmacy_choice",
    }
    state = {"stage": "awaiting_pharmacy_choice", "matchedSalt": salt,
             "brandOptions": None, "chosenBrand": brand}
    return response, state


async def run(message: str, lang: str, state: dict, coords: Optional[dict]) -> Optional[tuple[dict, dict]]:
    """Handle the message if it belongs to the flow (or to the Q&A answers
    that sit ahead of it). Returns (response, new_state), or None to let the
    endpoint carry on to its existing pharmacy search and the AI model.

    Never leaves a conversation stuck: a message that does not continue the
    current step is simply handled from scratch, and anything that falls
    through to the AI resets the stage to idle in the caller.
    """
    # 1. A tapped brand from the list we just offered. Checked by exact match
    #    against that list, so even the brands that are English words
    #    ("Onset") work when tapped.
    if state.get("stage") == "awaiting_brand_choice":
        chosen = knowledge.exact_brand(message, state.get("brandOptions") or [])
        if chosen:
            return await _pharmacy_list(chosen, state.get("matchedSalt"), lang, coords)

    product = knowledge.find_product(message)

    # 2. Q&A answers come first, as the knowledge base specifies — with any
    #    medicine name blanked out, so a brand like "Temp-Flu" is not taken
    #    for a question about the flu.
    qa = knowledge.match_qa(message, [product["span"]] if product else [])
    if qa:
        return ({"reply": knowledge.answer(qa, lang), "type": "QA_ANSWER",
                 "language": lang, "stage": "idle"},
                {"stage": "idle", "matchedSalt": None, "brandOptions": None, "chosenBrand": None})

    if not product:
        return None

    # 3. Asking ABOUT a medicine is answered from the dictionary, not with a
    #    shopping list. This is also what lets a customer who is part-way
    #    through choosing a brand ask "what is paracetamol used for" and get
    #    an answer instead of the same list again.
    if knowledge.has_info_intent(message):
        summary = knowledge.salt_summary(product["salt"], lang,
                                         brand=product["name"] if product["kind"] == "brand" else None)
        if summary:
            return ({"reply": summary, "type": "SALT_INFO", "language": lang, "stage": "idle"},
                    {"stage": "idle", "matchedSalt": None, "brandOptions": None, "chosenBrand": None})

    # 4. A brand goes straight to the pharmacies; a salt offers its brands.
    if product["kind"] == "brand":
        return await _pharmacy_list(product["name"], product["salt"], lang, coords)
    return await _brand_list(product["salt"], lang)
