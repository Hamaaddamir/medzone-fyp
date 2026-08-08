import json
import urllib.request

BASE = "http://localhost:8000"

def chat(message):
    body = json.dumps({"message": message}).encode()
    req = urllib.request.Request(
        BASE + "/api/chat",
        data=body,
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode())

# Non-cached medical question → Groq + Gemini + SambaNova race
print("=== RACE TEST: Groq + Gemini + SambaNova ===")
for i in range(3):
    r = chat("Long-term effects of ibuprofen?")
    print(f"run {i+1}: {r.get('reply', '')[:80]}")

print("\nDone. Check uvicorn terminal for race winners.")