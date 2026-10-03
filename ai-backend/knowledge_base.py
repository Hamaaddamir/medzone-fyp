"""
MedZone knowledge base for PharmaBot's pre-AI layer.

Loads the four data files once, at import, and answers the questions the chat
endpoint asks before it would ever spend an AI call:

    detect_language()      Roman Urdu or English?
    match_emergency()      a medical emergency -> fixed triage answer
    match_refusal()        a question the bot must not answer (dosage, ...)
    match_qa()             a common question with a written answer
    find_product()         does the message name a salt or a brand?
    has_info_intent()      is the customer asking ABOUT a medicine, or to buy it?

Everything here is pure: no network, no state. That keeps it cheap to call on
every message and trivial to test.
"""
from __future__ import annotations

import json
import logging
import re
from pathlib import Path
from typing import Optional

logger = logging.getLogger(__name__)

_local_data = Path(__file__).resolve().parent / "data"
_root_data = Path(__file__).resolve().parent.parent / "data"
DATA_DIR = _local_data if _local_data.exists() else _root_data


def _load(name: str, default):
    try:
        with open(DATA_DIR / name, encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError) as err:
        # A missing file disables that feature rather than the whole bot.
        logger.warning("knowledge_base: could not load %s (%s)", name, err)
        return default


_TOKEN = re.compile(r"[a-z0-9]+")


def _tokens(text: str) -> list[str]:
    return _TOKEN.findall((text or "").lower())


def _term_pattern(term: str) -> re.Pattern:
    """
    Whole-term, case-insensitive, tolerant of spacing and hyphens.

    "Tab-500" matches "tab 500" and "tab500"; "Amoxicillin + Clavulanic Acid"
    matches "amoxicillin+clavulanic acid". The lookarounds stop a term matching
    inside a longer word ("Nims" inside "nimsulide" would be a different drug).
    """
    parts = re.split(r"[\s\-]+", term.strip())
    body = r"[\s\-]*".join(
        re.escape(p).replace(r"\+", r"\s*\+\s*") for p in parts if p
    )
    return re.compile(rf"(?<![a-z0-9]){body}(?![a-z0-9])", re.IGNORECASE)


# ─── Language ────────────────────────────────────────────────────────────────
#
# The data file's synonym keys cannot be used as-is to spot Roman Urdu: a lot
# of them are ordinary English ("diabetes", "vitamin", "stress", "infection",
# "cream", "syrup", "iron"...), so "I have diabetes" would be answered in Roman
# Urdu. Words that also exist in English are removed from the marker set
# below, and common Roman Urdu function words — the ones that actually signal
# the language, like "kahan" and "milega" — are added, because the data file
# has neither of those.

ROMAN_URDU_FUNCTION_WORDS = {
    "kahan", "kaha", "kahin", "milega", "milegi", "milenge", "milta", "milti",
    "sakta", "sakti", "sakte", "kaise", "kese", "kaisa", "kaisi", "kyun", "kyu",
    "kyon", "kab", "kaun", "kaunsi", "konsi", "kitna", "kitni", "kitne", "hain",
    "hoon", "hun", "hota", "hoti", "nahi", "nahin", "aur", "bhi", "wala", "wali",
    "wale", "karo", "karna", "karen", "karein", "karta", "karti", "lena", "leni",
    "lun", "loon", "chahta", "chahti", "dijiye", "dein", "batayen", "bataiye",
    "bataein", "aap", "apko", "aapko", "humein", "hamen", "yeh", "woh", "abhi",
    "jaldi", "theek", "thik", "bohat", "bahut", "zyada", "sasta", "sasti",
    "saste", "qareeb", "kareeb", "paas", "dukan", "dukaan", "dawakhana",
    "shukriya", "assalam", "salam", "jee", "haan", "kuch", "raha", "rahi",
    "rahe", "gaya", "gayi", "jata", "jati", "hy", "hai", "mujhe", "chahiye",
}

# Tokens that appear in the Roman Urdu data but are also English (or are
# product names that belong to neither language). None of these can decide
# the language on their own.
ENGLISH_OR_NEUTRAL = {
    # filler words that are English
    "ko", "se", "me", "par", "medicine", "tablet", "do", "den", "lie", "for",
    "the", "a", "an", "of", "best", "good", "mere",
    # synonym-key tokens that are English words
    "tap", "sir", "pet", "band", "dane", "keel", "gala", "sill", "pip", "warm",
    "migraine", "acidity", "gas", "ulcer", "inhaler", "allergy", "alergy",
    "fungus", "sugar", "diabetes", "blood", "pressure", "high", "bp",
    "cholesterol", "thyroid", "prostate", "periods", "period", "pregnancy",
    "anemia", "vitamin", "vitamins", "calcium", "iron", "folic", "energy",
    "depression", "tension", "stress", "infection", "antibiotic", "typhoid",
    "malaria", "dengue", "tb", "ors", "bandage", "antiseptic", "dettol",
    "cream", "syrup", "injection", "drip", "chest", "loose", "motion",
    "muscle", "namkol", "dard"
}

# "dard" is deliberately in both worlds' way: it is Urdu, but it is also the
# single most common word English-writing Pakistani customers borrow ("sar
# dard", "I have dard"). Left out of the markers so a borrowed word alone does
# not flip an English sentence; "sar dard hai" still reads as Urdu via "hai".

# Of those, the ones that are genuinely both-ways short words or product names
# decide nothing. The rest are plain English medical words, and DO count as an
# English signal: "blood pressure medicine" is English even with no "the".
AMBIGUOUS_TOKENS = {
    "ko", "se", "par", "me", "do", "den", "lie", "mere", "tap", "sir", "pet",
    "band", "dane", "keel", "gala", "sill", "pip", "ors", "dettol", "namkol",
    "bp", "tb", "dard",
}

ENGLISH_FUNCTION_WORDS = {
    "i", "the", "is", "are", "am", "what", "where", "how", "can", "could",
    "do", "does", "need", "want", "have", "has", "my", "me", "for", "please",
    "buy", "get", "find", "price", "cost", "near", "available", "used", "use",
    "take", "tell", "about", "which", "who", "when", "why", "will", "would",
    "should", "any", "some", "a", "an", "to", "of", "in", "on", "with", "and",
    "or", "it", "this", "that", "hi", "hello", "thanks", "thank", "you", "your",
    "there", "here", "sell", "stock", "order", "cheapest", "nearby",
}


# ─── Intent ──────────────────────────────────────────────────────────────────
#
# A message that names a medicine is either asking to BUY it ("paracetamol
# kahan milega", or just "paracetamol") or asking ABOUT it ("what is
# paracetamol used for"). Only the first should open the brand list — the
# second is exactly the interruption the flow must not swallow.

INFO_INTENT = [
    "what is", "what's", "whats", "what are", "used for", "use of", "uses of",
    "side effect", "side-effect", "how does", "how do", "tell me about",
    "information", "info about", "what does", "purpose of",
    "kya hai", "kya hota", "kis liye", "kis cheez", "kis kaam", "kaam kya",
    "faida", "fayda", "faide", "nuqsan", "nuksan", "ke bare", "ke baare",
    "kya karti", "kya karta",
]

# Wins over INFO_INTENT: "what is the price of panadol" is a purchase question.
BUY_INTENT = [
    "price", "cost", "buy", "order", "where", "near", "cheap", "stock",
    "available", "kahan", "milega", "milegi", "khareed", "kitne ki",
    "kitne ka", "qeemat", "rate", "sasta", "sasti",
]

# Matched at the start of a word, not anywhere: as raw substrings "disorder"
# contains "order" and "moderate" contains "rate", and both would read as a
# purchase. A suffix is still allowed, so "prices" matches "price".
_INFO_RE = re.compile(r"(?<![a-z])(?:" + "|".join(re.escape(k) for k in INFO_INTENT) + ")")
_BUY_RE = re.compile(r"(?<![a-z])(?:" + "|".join(re.escape(k) for k in BUY_INTENT) + ")")

# Brands that are ordinary English words. Matched only when they are the whole
# message (a tapped button), never inside a sentence — "the onset of fever"
# must not open an Ondansetron flow.
AMBIGUOUS_BRANDS = {"onset", "candid", "valance"}


class KnowledgeBase:
    def __init__(self) -> None:
        kb = _load("chatbot_knowledge.json", {})
        self.system_prompt: str = kb.get("systemPrompt", "")
        self.emergency: list[dict] = kb.get("emergencyTriage", [])
        self.refusals: list[dict] = kb.get("refusalTopics", [])
        self.qa_pairs: list[dict] = kb.get("qaPairs", [])

        salts = _load("salt_dictionary.json", [])
        self.salts: dict[str, dict] = {s["saltName"]: s for s in salts if s.get("saltName")}

        self.salt_brands: dict[str, list[str]] = _load("salt_to_brands.json", {}).get("saltToBrands", {})

        # Every name a customer might type, longest first so "Panadol Extra"
        # is found before "Panadol" and "Dispirin Paracetamol" before
        # "Paracetamol".
        terms: list[tuple[str, str, str, str]] = []  # (term, kind, canonical, salt)
        for salt_name, salt in self.salts.items():
            for name in {salt_name, *salt.get("aliases", [])}:
                terms.append((name, "salt", salt_name, salt_name))
        for salt_name, brands in self.salt_brands.items():
            for brand in brands:
                terms.append((brand, "brand", brand, salt_name))
        terms.sort(key=lambda t: len(t[0]), reverse=True)
        self._terms = [(t, kind, canon, salt, _term_pattern(t)) for t, kind, canon, salt in terms]

        ru = _load("roman_urdu_search.json", {})
        markers = set(ROMAN_URDU_FUNCTION_WORDS)
        for word in ru.get("fillerWords", []):
            markers.update(_tokens(word))
        for key in ru.get("synonyms", {}):
            markers.update(_tokens(key))
        self.urdu_markers = markers - ENGLISH_OR_NEUTRAL - ENGLISH_FUNCTION_WORDS
        self.english_words = ENGLISH_OR_NEUTRAL - AMBIGUOUS_TOKENS

        # The same file's synonym KEYS are a Roman Urdu health vocabulary
        # ("bukhar", "gala kharab", "neend nahi"). The domain filter in
        # main.py is an English keyword list, so without this every Roman Urdu
        # symptom message is turned away before it can be answered. Whole-term
        # matching, so "gas" does not fire inside "gastric".
        self._health_patterns = [
            _term_pattern(key) for key in ru.get("synonyms", {}) if key.strip()
        ]

        self._qa_patterns = [
            (entry, [_term_pattern(t) for t in entry.get("triggers", []) if t.strip()])
            for entry in self.qa_pairs
        ]

    # ── language ─────────────────────────────────────────────────────────────
    def detect_language(self, message: str) -> Optional[str]:
        """'ur', 'en', or None when the message carries no signal either way
        (a bare medicine name, a number). None lets the caller keep whatever
        language the conversation was already in."""
        toks = _tokens(message)
        if any(t in self.urdu_markers for t in toks):
            return "ur"
        if any(t in ENGLISH_FUNCTION_WORDS or t in self.english_words for t in toks):
            return "en"
        return None

    def has_health_term(self, message: str) -> bool:
        """True when the message names a symptom, condition or remedy in the
        Roman Urdu vocabulary. Used only to decide whether a message is about
        health at all — it says nothing about what the answer should be."""
        return any(p.search(message or "") for p in self._health_patterns)

    # ── fixed answers ────────────────────────────────────────────────────────
    @staticmethod
    def _pick(entry: dict, lang: str) -> str:
        if lang == "ur" and entry.get("answer_ur"):
            return entry["answer_ur"]
        return entry.get("answer_en") or entry.get("answer_ur") or ""

    def match_emergency(self, message: str) -> Optional[dict]:
        # Plain substring, as specified, and on the raw message: for an
        # emergency a false positive costs a cautious answer, a false negative
        # could cost a life. "overdosed" must still hit "overdose".
        low = (message or "").lower()
        for entry in self.emergency:
            if any(t.lower() in low for t in entry.get("triggers", []) if t.strip()):
                return entry
        return None

    def match_refusal(self, message: str) -> Optional[dict]:
        # Substring too: refusing a dosage question by mistake is safe.
        low = (message or "").lower()
        for entry in self.refusals:
            if any(t.lower() in low for t in entry.get("triggers", []) if t.strip()):
                return entry
        return None

    def match_qa(self, message: str, mask_spans: list[tuple[int, int]] = ()) -> Optional[dict]:
        """Whole-term matching, with any medicine names blanked out first.
        Without the mask, the brand "Temp-Flu" would trigger the cold-and-flu
        answer and the customer would never reach the pharmacies."""
        text = message or ""
        for start, end in mask_spans:
            text = text[:start] + " " * (end - start) + text[end:]
        for entry, patterns in self._qa_patterns:
            if any(p.search(text) for p in patterns):
                return entry
        return None

    def answer(self, entry: dict, lang: str) -> str:
        return self._pick(entry, lang)

    # ── medicines ────────────────────────────────────────────────────────────
    def find_product(self, message: str) -> Optional[dict]:
        """The longest salt or brand named in the message.

        On a tie a brand wins over a salt: some names are both (Buscopan,
        Betadine, ORS, Ampicillin...), and a customer who typed a product
        name should go straight to where it is sold rather than be shown a
        list containing the thing they just asked for.
        """
        text = message or ""
        whole = text.strip().lower()
        best = None
        for term, kind, canonical, salt, pattern in self._terms:
            if kind == "brand" and term.lower() in AMBIGUOUS_BRANDS and whole != term.lower():
                continue
            m = pattern.search(text)
            if not m:
                continue
            length = m.end() - m.start()
            if (best is None
                    or length > best["length"]
                    or (length == best["length"] and kind == "brand" and best["kind"] == "salt")):
                best = {"kind": kind, "name": canonical, "salt": salt,
                        "span": (m.start(), m.end()), "length": length}
        return best

    def exact_brand(self, message: str, options: list[str]) -> Optional[str]:
        """A tapped button sends the brand as the whole message; accept it by
        exact match against the list that was offered, ambiguous names
        included."""
        low = (message or "").strip().lower()
        for option in options or []:
            if option.lower() == low:
                return option
        return None

    @staticmethod
    def has_info_intent(message: str) -> bool:
        low = (message or "").lower()
        if _BUY_RE.search(low):
            return False
        return bool(_INFO_RE.search(low))

    def brands_for(self, salt: str) -> list[str]:
        return list(self.salt_brands.get(salt, []))

    def salt_summary(self, salt: str, lang: str, brand: Optional[str] = None) -> str:
        """Part of the answer to "what is paracetamol used for" — composed
        from the dictionary, no AI. The data itself is English; for Roman Urdu
        the framing and labels are Roman Urdu and the medical terms stay as
        written, which is how they are normally used in Pakistan."""
        entry = self.salts.get(salt)
        if not entry:
            return ""
        subject = brand or salt
        lines = []
        if brand and brand.lower() != salt.lower():
            lines.append(f"{brand} mein {salt} hota hai." if lang == "ur" else f"{brand} contains {salt}.")
        if entry.get("descriptionTemplate"):
            lines.append(f"{subject} {entry['descriptionTemplate']}")
        uses = entry.get("uses") or []
        effects = entry.get("sideEffects") or []
        warnings = entry.get("warnings") or []
        if lang == "ur":
            if uses:
                lines.append("Kis liye istemal hoti hai: " + ", ".join(uses) + ".")
            if effects:
                lines.append("Mumkinah side effects: " + ", ".join(effects) + ".")
            for w in warnings[:2]:
                lines.append("⚠️ " + w)
            lines.append("Yeh sirf aam maloomat hai. Apne doctor ya pharmacist se mashwara zaroor karein.")
        else:
            if uses:
                lines.append("Commonly used for: " + ", ".join(uses) + ".")
            if effects:
                lines.append("Possible side effects: " + ", ".join(effects) + ".")
            for w in warnings[:2]:
                lines.append("⚠️ " + w)
            lines.append("This is general information only. Please consult a doctor or pharmacist.")
        return "\n".join(lines)


knowledge = KnowledgeBase()
