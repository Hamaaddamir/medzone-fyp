"""
Per-conversation state for PharmaBot's medicine-finding flow.

In memory, keyed by the session id the chat widget sends. Lives only as long
as an active chat: an entry is dropped after 30 idle minutes, and the store is
capped so a flood of new sessions cannot grow it without bound.

In memory on purpose: the flow only has to survive a few clicks, and the
existing `Conversation` MongoDB model is for customer-to-pharmacist chat, not
the bot. Note this is per process — under several uvicorn workers a customer
could land on a worker that has not seen their session, and would simply start
the flow again.
"""
from __future__ import annotations

import re
import time
from threading import Lock
from typing import Optional

IDLE_TTL_SECONDS = 30 * 60
MAX_SESSIONS = 5000

# Ids the widget generates are UUIDs. Anything else is refused rather than
# stored — in particular the old "default" that ChatRequest falls back to,
# which every client without an id would otherwise share, putting one
# customer's half-finished flow in front of another.
_VALID_ID = re.compile(r"^[A-Za-z0-9_-]{16,100}$")


def blank_state() -> dict:
    return {
        "stage": "idle",  # 'idle' | 'awaiting_brand_choice' | 'awaiting_pharmacy_choice'
        "matchedSalt": None,
        "brandOptions": None,
        "chosenBrand": None,
        # Remembered so a tapped brand — which carries no language of its own —
        # is answered in the language the customer was already using.
        "language": None,
    }


class ConversationStore:
    def __init__(self) -> None:
        self._data: dict[str, tuple[float, dict]] = {}
        self._lock = Lock()

    @staticmethod
    def is_valid_id(session_id: Optional[str]) -> bool:
        return isinstance(session_id, str) and bool(_VALID_ID.match(session_id))

    def _prune(self, now: float) -> None:
        expired = [k for k, (ts, _) in self._data.items() if now - ts > IDLE_TTL_SECONDS]
        for k in expired:
            del self._data[k]
        if len(self._data) > MAX_SESSIONS:
            # Oldest first.
            for k, _ in sorted(self._data.items(), key=lambda kv: kv[1][0])[: len(self._data) - MAX_SESSIONS]:
                del self._data[k]

    def get(self, session_id: Optional[str]) -> dict:
        if not self.is_valid_id(session_id):
            return blank_state()
        now = time.time()
        with self._lock:
            self._prune(now)
            entry = self._data.get(session_id)
            return dict(entry[1]) if entry else blank_state()

    def save(self, session_id: Optional[str], state: dict) -> None:
        if not self.is_valid_id(session_id):
            return
        with self._lock:
            self._data[session_id] = (time.time(), dict(state))
            self._prune(time.time())


conversations = ConversationStore()
