import sys
import os
import re
import json
import io
import time
import asyncio
import httpx
from typing import Optional, List

# Reconfigure stdout/stderr for UTF-8 encoding on Windows
if sys.platform == 'win32':
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
        sys.stderr.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

from fastapi import FastAPI, HTTPException, UploadFile, File, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from PIL import Image

# Try importing Gemini
try:
    from google import genai
    from google.genai import types
    GEMINI_AVAILABLE = True
except ImportError:
    GEMINI_AVAILABLE = False
    print("⚠️ google-genai not installed. Run: pip install google-genai")

# Try importing Groq
try:
    from groq import Groq
    GROQ_AVAILABLE = True
except ImportError:
    GROQ_AVAILABLE = False
    print("⚠️ groq not installed. Run: pip install groq")

# Try importing OCR
try:
    import pytesseract
    OCR_AVAILABLE = True
except ImportError:
    OCR_AVAILABLE = False
    print("⚠️ pytesseract/Pillow not installed. Run: pip install pytesseract Pillow")

# Your existing imports
from config import settings
from guardrails import PharmaGuardrails
from knowledge_base import knowledge
from conversation_state import conversations, blank_state
import product_flow

# ============================================================
# MEDICAL KNOWLEDGE CACHE (40 Entries)
# ============================================================
MEDICAL_CACHE = {
    # === 25 SIMPLE Q&As ===
    "what is panadol": "Panadol (Paracetamol/Acetaminophen) is a pain reliever and fever reducer. Side effects are rare but liver damage can occur with overdose. For how much to take and how often, please ask the pharmacist at the counter or your doctor — it depends on your age, weight and other medicines.",
    "what is paracetamol": "Paracetamol (Panadol) is used for mild to moderate pain and fever. It's gentle on the stomach. Avoid alcohol while taking it. For how much to take and how often, please ask the pharmacist at the counter or your doctor — it depends on your age, weight and other medicines.",
    "side effects of panadol": "Panadol side effects are usually mild: nausea, stomach upset, insomnia, or headache. Serious: liver damage (yellow skin, dark urine) if overdosed. Seek immediate help if you suspect overdose.",
    "what is brufen": "Brufen (Ibuprofen) is a non-steroidal anti-inflammatory drug (NSAID) used for pain, inflammation, and fever. Take with food to avoid stomach upset. Avoid if you have ulcers or kidney problems.",
    "side effects of brufen": "Brufen side effects: stomach pain, heartburn, nausea, dizziness, headache. Long-term use may cause kidney issues or stomach ulcers. Avoid alcohol and take with meals.",
    "what is augmentin": "Augmentin (Amoxicillin/Clavulanate) is a broad-spectrum antibiotic for bacterial infections like respiratory, ear, sinus, and urinary tract infections. Complete the full course even if you feel better.",
    "side effects of augmentin": "Augmentin side effects: diarrhea, nausea, vomiting, skin rash, yeast infection. Seek help for severe diarrhea, allergic reactions (swelling, breathing difficulty), or jaundice.",
    "panadol vs brufen": "Panadol (Paracetamol) = pain/fever relief, gentle on stomach, no anti-inflammatory effect. Brufen (Ibuprofen) = pain/fever/inflammation relief, but harsher on stomach and kidneys. For swelling or injury: Brufen. For simple fever/headache: Panadol.",
    "how to use flagyl": "Flagyl (Metronidazole) is an antibiotic for bacterial and parasitic infections. Take it exactly as your doctor prescribed. AVOID alcohol completely during treatment and for 48 hours after — severe reactions can occur.",
    "best medicine for fever": "For fever: Panadol (Paracetamol) is the safest first choice. Brufen (Ibuprofen) is also effective. Stay hydrated, rest, and see a doctor if fever lasts more than 3 days or exceeds 103°F (39.4°C). For how much to take and how often, please ask the pharmacist at the counter or your doctor — it depends on your age, weight and other medicines.",
    "best medicine for headache": "For headaches: Panadol (Paracetamol) is the safest option. For tension headaches with muscle pain, Brufen (Ibuprofen) may work better. Rest in a dark room, stay hydrated. Seek help for sudden severe headaches or headaches with vision changes. For how much to take and how often, please ask the pharmacist at the counter or your doctor — it depends on your age, weight and other medicines.",
    "best medicine for stomach pain": "For stomach pain: first identify the cause. For gas/indigestion: antacids like Gaviscon. For cramps: Buscopan (Hyoscine). For diarrhea: ORS + Imodium. Avoid spicy food. See a doctor for severe, persistent, or bloody stomach pain.",
    "what is ciprofloxacin used for": "Ciprofloxacin is a fluoroquinolone antibiotic for urinary tract infections, respiratory infections, skin infections, and some stomach infections. Take with plenty of water. Avoid in pregnancy and children. Side effects: nausea, tendon pain, sensitivity to sunlight.",
    "common antibiotics": "Common antibiotics: Amoxicillin (Augmentin), Azithromycin, Ciprofloxacin, Metronidazole (Flagyl), Cefixime. Each treats different bacteria. Always complete the full course. Never self-prescribe — wrong antibiotic can worsen resistance.",
    "medicine for cold and flu": "For cold/flu: Panadol for fever/aches, antihistamines like Cetirizine for runny nose, cough syrup (expectorant for wet cough, suppressant for dry cough), vitamin C, rest, and fluids. Antibiotics do NOT work for viral colds.",
    "vitamin d deficiency symptoms": "Vitamin D deficiency symptoms: fatigue, bone pain, muscle weakness, mood changes (depression), frequent infections, hair loss. Treatment: Vitamin D3 supplements and sunlight exposure. Get a blood test to confirm levels. For how much to take and how often, please ask the pharmacist at the counter or your doctor — it depends on your age, weight and other medicines.",
    "what is omeprazole": "Omeprazole is a proton pump inhibitor (PPI) that reduces stomach acid. Used for acid reflux, GERD, stomach ulcers, and heartburn. It works best taken before a meal. Long-term use may affect calcium and B12 absorption — consult your doctor.",
    "blood pressure medicine names": "Common BP medicines: Amlodipine (calcium channel blocker), Losartan (ARB), Metoprolol (beta-blocker), Enalapril (ACE inhibitor), Hydrochlorothiazide (diuretic). Never stop BP medication suddenly. Monitor BP regularly.",
    "diabetes medicine names": "Common diabetes medicines: Metformin (first-line for Type 2), Glimepiride, Sitagliptin, Insulin (various types). Type 1 requires insulin. Diet control and exercise are equally important. Monitor blood sugar regularly.",
    "medicine for allergies": "For allergies: Cetirizine or Loratadine (non-drowsy antihistamines) for sneezing/itching. For skin allergies: hydrocortisone cream. For severe reactions (swelling, breathing difficulty): seek emergency help immediately. Avoid known triggers.",
    "painkiller for toothache": "For toothache: Panadol (Paracetamol) helps, and Brufen (Ibuprofen) also helps with inflammation. Apply clove oil for temporary relief. See a dentist ASAP — painkillers mask the problem, they don't fix it. For how much to take and how often, please ask the pharmacist at the counter or your doctor — it depends on your age, weight and other medicines.",
    "medicine for diarrhea": "For diarrhea: ORS (Oral Rehydration Salts) is the most important — prevents dehydration. Loperamide (Imodium) for adults only if no fever/blood. Zinc supplements help recovery. Avoid dairy and spicy food. See a doctor if diarrhea lasts >2 days or has blood.",
    "what is insulin": "Insulin is a hormone that regulates blood sugar. In Type 1 diabetes, the body doesn't produce insulin — injections are essential. In Type 2, insulin may be needed if oral medicines fail. Types: Rapid-acting, Short-acting, Intermediate, Long-acting. Store in refrigerator.",
    "how to store medicines": "Store medicines: in a cool, dry place away from direct sunlight and moisture. Most need room temperature (15-25°C). Insulin and some antibiotics need refrigeration. Keep away from children. Check expiry dates. Do not use medicines that changed color or smell.",
    "can i take panadol empty stomach": "Yes, Panadol (Paracetamol) can be taken on an empty stomach — it's gentle on the stomach. However, if you feel nauseous, take it with a small snack. Avoid alcohol. For how much to take and how often, please ask the pharmacist at the counter or your doctor — it depends on your age, weight and other medicines.",

    # === 15 SYMPTOM-BASED ("I have X, what should I do?") ===
    "i have a headache what should i do": "For headaches: Take Panadol (Paracetamol). Rest in a dark, quiet room. Drink plenty of water. Avoid screens and bright lights. If the headache is severe, sudden, or accompanied by vision changes, vomiting, or neck stiffness, see a doctor immediately. For how much to take and how often, please ask the pharmacist at the counter or your doctor — it depends on your age, weight and other medicines.",
    "i have fever what should i do": "For fever: Take Panadol. Stay hydrated with water and ORS. Rest. Wear light clothing. Use a damp cloth on forehead. See a doctor if fever lasts more than 3 days, exceeds 103°F (39.4°C), or comes with rash, confusion, or breathing difficulty. For how much to take and how often, please ask the pharmacist at the counter or your doctor — it depends on your age, weight and other medicines.",
    "i have stomach pain what should i do": "For stomach pain: First identify the cause. For gas/indigestion: take antacids like Gaviscon and avoid spicy/oily food. For cramps: Buscopan helps. For diarrhea: ORS is essential. Apply a warm compress. See a doctor immediately for severe, persistent, or bloody pain.",
    "i have a cold what should i do": "For a cold: Rest, drink warm fluids (soup, tea, honey-lemon water). Take Panadol for fever/aches. Cetirizine for runny nose. Saline nasal spray helps congestion. Vitamin C and zinc support recovery. Antibiotics do NOT treat viral colds. See a doctor if symptoms worsen after 5 days.",
    "i have cough what should i do": "For cough: Stay hydrated. Warm salt water gargles help. For dry cough: cough suppressant syrup. For wet/phlegmy cough: expectorant syrup. Honey soothes throat. Avoid cold drinks and smoke. See a doctor if cough lasts >2 weeks, has blood, or causes breathing difficulty.",
    "i feel bloated after eating what should i do": "Bloating after eating can mean lactose intolerance, overeating, or gas buildup. Try: smaller meals, eat slowly, avoid carbonated drinks and beans, walk for 10-15 minutes after eating, try antacids or simethicone drops. If persistent, consult a doctor to check for food intolerance or IBS.",
    "i have heartburn what should i do": "For heartburn: Avoid spicy, acidic, and fried foods. Don't lie down for 2 hours after eating. Elevate your head while sleeping. Take antacids like Gaviscon for quick relief. For frequent heartburn, ask the pharmacist about an acid reducer like omeprazole. See a doctor if it occurs more than twice a week.",
    "i feel dizzy what should i do": "For dizziness: Sit or lie down immediately to avoid falling. Drink water — dehydration is a common cause. Eat something if you haven't — low blood sugar causes dizziness. Move slowly when standing. See a doctor if dizziness is severe, frequent, or accompanied by chest pain, headache, or fainting.",
    "i have body pain what should i do": "For body pain: Panadol (Paracetamol) is safest. Brufen (Ibuprofen) helps if inflammation is present. Rest, warm baths, and gentle stretching help. Drink plenty of fluids. See a doctor if pain is severe, localized, or lasts more than 3 days. For how much to take and how often, please ask the pharmacist at the counter or your doctor — it depends on your age, weight and other medicines.",
    "i have sore throat what should i do": "For sore throat: Gargle with warm salt water. Drink warm honey-lemon tea. Take Panadol for pain. Lozenges soothe irritation. Avoid cold drinks and shouting. If accompanied by high fever, difficulty swallowing, or white patches, see a doctor — it may be strep throat.",
    "i have runny nose what should i do": "For runny nose: Cetirizine or Loratadine (non-drowsy antihistamines) help. Saline nasal spray clears congestion. Stay hydrated. Use tissues gently to avoid irritation. If accompanied by fever and body aches, it may be flu. See a doctor if nasal discharge is thick, yellow/green, or lasts >10 days.",
    "i feel nauseous what should i do": "For nausea: Sip small amounts of ginger tea or clear fluids. Eat bland foods (crackers, toast, bananas). Avoid greasy, spicy, or strong-smelling foods. Rest. Ginger capsules or domperidone can help. See a doctor if vomiting is severe, has blood, or lasts >24 hours.",
    "i have constipation what should i do": "For constipation: Drink 8-10 glasses of water daily. Eat fiber-rich foods (fruits, vegetables, whole grains). Walk or exercise regularly. Try stool softeners or fiber supplements (ispaghula husk). Avoid holding it in. See a doctor if constipation lasts >1 week or has blood.",
    "i have back pain what should i do": "For back pain: Rest but don't stay in bed — gentle movement helps. Apply a warm compress or heating pad. Panadol or Brufen helps with pain. Gentle stretching and proper posture are important. Avoid heavy lifting. See a doctor if pain radiates to legs, causes numbness, or follows an injury.",
    "i have toothache what should i do": "For toothache: Rinse with warm salt water. Take Panadol or Brufen for pain. Apply clove oil to the affected tooth for temporary relief. Cold compress on cheek reduces swelling. See a dentist ASAP — painkillers only mask symptoms, they don't treat the underlying cause. For how much to take and how often, please ask the pharmacist at the counter or your doctor — it depends on your age, weight and other medicines.",
    "i am feeling sick": "I understand you're not feeling well. To help you better, could you describe your specific symptoms? For example: fever, headache, nausea, cough, body pain, or dizziness.",
    "feeling sick": "I understand you're not feeling well. To help you better, could you describe your specific symptoms? For example: fever, headache, nausea, cough, body pain, or dizziness.",
    "not feeling well": "I understand you're not feeling well. To help you better, could you describe your specific symptoms? For example: fever, headache, nausea, cough, body pain, or dizziness.",
    "i am sick": "I understand you're not feeling well. To help you better, could you describe your specific symptoms? For example: fever, headache, nausea, cough, body pain, or dizziness.",
    "i am feeling diarrhea what should i do": "For diarrhea: Drink plenty of fluids (ORS solution), eat bland foods (banana, rice, toast), avoid dairy and spicy food. If blood in stool, high fever, or severe dehydration, see a doctor immediately.",
    "i am feeling dizzy what should i do": "For dizziness: Sit or lie down immediately to prevent falling. Drink water or juice. Avoid sudden movements. If dizziness is severe, persistent, or accompanied by chest pain, severe headache, or fainting, see a doctor immediately.",
    "i am feeling headache, fever and cough": "For headache, fever, and cough: Take Panadol (Paracetamol) for fever/headache. For cough, use Dextromethorphan syrup (e.g., Corex, Benadryl) or lozenges. Stay hydrated, rest, and use a humidifier. If fever lasts more than 3 days, cough has blood, or breathing is difficult, see a doctor immediately. For how much to take and how often, please ask the pharmacist at the counter or your doctor — it depends on your age, weight and other medicines.",
    "i am feeling headache and fever": "For headache and fever: Take Panadol (Paracetamol). Drink plenty of fluids. Rest in a cool, quiet room. If fever is above 103°F (39.4°C), lasts more than 3 days, or accompanied by stiff neck, confusion, or rash, see a doctor immediately. For how much to take and how often, please ask the pharmacist at the counter or your doctor — it depends on your age, weight and other medicines.",
    "i have a cough and fever": "For cough and fever: Take Panadol (Paracetamol) for fever. For cough, use Dextromethorphan syrup or warm honey-lemon water. Stay hydrated and rest. If cough produces blood, breathing is hard, or fever lasts more than 3 days, see a doctor.",
    "i have stomach pain and diarrhea": "For stomach pain and diarrhea: Take ORS (oral rehydration salts) to prevent dehydration. Eat bland foods (BRAT diet: banana, rice, applesauce, toast). Avoid dairy, spicy, and fatty foods. If blood in stool, severe abdominal pain, or dehydration signs (dry mouth, dizziness), see a doctor immediately.",
}

def check_cache(user_msg: str) -> Optional[str]:
    """Exact match against medical cache"""
    msg = user_msg.lower().strip().rstrip("?.!")
    if msg in MEDICAL_CACHE:
        return MEDICAL_CACHE[msg]
    return None

# ============================================================
# VAGUE SYMPTOM DETECTION
# ============================================================
VAGUE_SYMPTOM_WORDS = ["sick", "feeling sick", "not well", "unwell", "feeling bad", "not feeling good"]
SPECIFIC_SYMPTOM_WORDS = ["fever", "headache", "cough", "pain", "nausea", "dizziness", "cold", "flu", "stomach", "chest", "throat"]
VAGUE_SYMPTOM_RESPONSE = "I want to help, but I need a bit more detail. Could you tell me your specific symptoms? For example: headache, fever, cough, stomach pain, dizziness, diarrhea, etc."
# Answering a Roman Urdu message in English switches the customer's language,
# which the system prompt forbids. These two canned replies are the only ones
# that reach a customer without passing through the model, so they need their
# own translation.
VAGUE_SYMPTOM_RESPONSE_UR = "Main madad karna chahta hoon, lekin thori tafseel chahiye. Aap ki kya takleef hai? Misal ke taur par: sar dard, bukhar, khansi, pait dard, chakkar, ya dast."

def is_vague_symptom(message: str) -> bool:
    """Check if the user's message is too vague/broad about symptoms"""
    msg = message.lower()
    return any(w in msg for w in VAGUE_SYMPTOM_WORDS) and not any(w in msg for w in SPECIFIC_SYMPTOM_WORDS)

# ============================================================
# MEDICINE WALL (Strong Domain Restriction)
# ============================================================
MEDICINE_KEYWORDS = [
    'medicine', 'drug', 'pharmacy', 'pill', 'tablet', 'syrup', 'injection', 'capsule', 'drops', 'cream', 'ointment',
    'panadol', 'brufen', 'augmentin', 'flagyl', 'cipro', 'omeprazole', 'metformin', 'amlodipine', 'azithromycin',
    'paracetamol', 'ibuprofen', 'amoxicillin', 'metronidazole', 'cetirizine', 'loratadine', 'insulin',
    'fever', 'headache', 'pain', 'stomach', 'diabetes', 'blood pressure', 'bp', 'sugar', 'thyroid',
    'antibiotic', 'vitamin', 'dosage', 'side effect', 'prescription', 'dose', 'mg', 'ml',
    'doctor', 'hospital', 'clinic', 'symptom', 'treatment', 'cure', 'remedy', 'health', 'medical', 'patient',
    'cough', 'cold', 'flu', 'allergy', 'infection', 'inflammation', 'nausea', 'vomiting', 'diarrhea',
    'toothache', 'back pain', 'muscle pain', 'joint pain', 'eye drop', 'ear drop', 'nasal spray',
    'd3', 'b12', 'folic acid', 'calcium', 'iron', 'zinc', 'multivitamin',
    'where can i get', 'where to buy', 'where to find', 'pharmacy near', 'medicine price', 'medicine cost',
    'bloating', 'heartburn', 'dizzy', 'dizziness', 'sore throat', 'runny nose', 'nauseous', 'constipation',
    'feeling sick', 'not feeling well', 'sick', 'unwell', 'not well', 'feeling bad', 'what should i do', 'what should i take', 'i have', 'i feel',
    'chest pain', 'shortness of breath', 'rash', 'itching', 'swelling', 'burning', 'acidity', 'gas',
    'dehydration', 'fatigue', 'weakness', 'appetite', 'weight loss', 'weight gain', 'sleep', 'anxiety',
    'depression', 'stress', 'pregnancy', 'baby', 'child', 'children', 'elderly', 'diagnosis',
    'pharmacist', 'medication', 'tablet', 'syrup', 'suspension', 'injection', 'iv', 'drip', 'surgery',
    'wound', 'bandage', 'first aid', 'emergency', 'ambulance', 'ward', 'icu', 'operation',
    # Conversational follow-up words (user answering follow-up questions about symptoms)
    'experiencing', 'since', 'morning', 'evening', 'night', 'days', 'hours', 'weeks', 'months',
    'started', 'began', 'worsening', 'better', 'worse', 'improving', 'continuing', 'persisting',
    'slight', 'mild', 'severe', 'constant', 'occasional',
]

WALL_REDIRECT = "I'm MedZone AI, designed to help with medicine, pharmacy, and health-related questions. How can I assist with your health needs today?"
WALL_REDIRECT_UR = "Main MedZone AI hoon — main dawaon, pharmacy aur sehat se juray sawalon mein madad karta hoon. Aaj main aap ki kya madad kar sakta hoon?"

def is_medical_question(msg: str) -> bool:
    """Check if question is medicine/pharmacy/health related.

    The keyword list above is English-only, so a Roman Urdu symptom message
    ("mera gala kharab hai") used to be turned away without ever reaching the
    model. The knowledge base's Roman Urdu health vocabulary is checked as a
    second chance — it recognises the symptom, not the language, so ordinary
    Roman Urdu small talk is still shown the door.
    """
    msg_lower = msg.lower()
    if any(kw in msg_lower for kw in MEDICINE_KEYWORDS):
        return True
    return knowledge.has_health_term(msg)

app = FastAPI(
    title="MedZone AI Backend",
    description="Pharmacy AI Bot with Safety Guardrails - Multi-API Fallback",
    version="3.0.0"
)

# CORS
allowed_origins = [
    "http://localhost:5173",
    "http://localhost:5174",
    "http://localhost:5175",
    "http://localhost:3000",
    "http://127.0.0.1:5173",
    "http://127.0.0.1:5174",
    "http://127.0.0.1:5175",
    "https://medzone-fyp.vercel.app",
]
frontend_url = os.getenv("FRONTEND_URL")
if frontend_url:
    allowed_origins.append(frontend_url.rstrip("/"))

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_origin_regex=r"https://.*\.vercel\.app",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

guardrails = PharmaGuardrails()

# ============================================================
# MULTI-API CLIENT SETUP (Gemini + Groq + DeepSeek)
# ============================================================

# 1. Gemini Client (Primary)
gemini_client = None
gemini_doc_client = None

if GEMINI_AVAILABLE and settings.GEMINI_API_KEY:
    try:
        gemini_client = genai.Client(api_key=settings.GEMINI_API_KEY)
        print(f"✅ Gemini chat client ready")
    except Exception as e:
        print(f"⚠️ Gemini chat init failed: {e}")

if GEMINI_AVAILABLE and getattr(settings, 'GEMINI_DOC_KEY', None):
    try:
        gemini_doc_client = genai.Client(api_key=settings.GEMINI_DOC_KEY)
        print(f"✅ Gemini doc client ready")
    except Exception as e:
        print(f"⚠️ Gemini doc client failed: {e}")
        gemini_doc_client = None

if gemini_doc_client is None and gemini_client is not None:
    gemini_doc_client = gemini_client
    print("ℹ️ Using main Gemini client for prescriptions")

# 2. Groq Client (Fastest)
groq_client = None
if GROQ_AVAILABLE and settings.GROQ_API_KEY:
    try:
        groq_client = Groq(api_key=settings.GROQ_API_KEY)
        print("✅ Groq client ready")
    except Exception as e:
        print(f"⚠️ Groq init failed: {e}")

# 3. DeepSeek Client — uses plain HTTPS via httpx
DEEPSEEK_AVAILABLE = bool(settings.DEEPSEEK_API_KEY)
if DEEPSEEK_AVAILABLE:
    print("✅ DeepSeek client ready")
else:
    print("⚠️ DEEPSEEK_API_KEY not set — DeepSeek disabled")

# Models configuration
MODELS_TO_TRY = ["gemini-2.0-flash", "gemini-2.5-flash", "gemini-2.5-pro"]

# Pydantic models
class ChatRequest(BaseModel):
    message: str
    session_id: Optional[str] = "default"
    user_id: Optional[str] = None
    context: Optional[dict] = None

class ChatResponse(BaseModel):
    reply: str
    type: str
    follow_up_needed: bool = False
    # ── Medicine-finding flow (product_flow.py). All optional, so every
    # existing response is unchanged. ──
    language: Optional[str] = None          # 'en' | 'ur' — the widget labels buttons in it
    stage: Optional[str] = None             # the conversation stage after this reply
    options: Optional[List[dict]] = None    # brand buttons: {label, value, available}
    pharmacies: Optional[List[dict]] = None # pharmacy cards
    hasLocation: Optional[bool] = None      # False -> cards have no distance

class PrescriptionResponse(BaseModel):
    extracted_text: str
    medicines: List[str]
    warnings: List[str]
    summary: str
    type: str

def _coords_from(context) -> Optional[dict]:
    """The customer's location, if the widget sent a usable one. Range-checked
    rather than trusted: NaN fails every comparison and is dropped too."""
    if not isinstance(context, dict):
        return None
    raw = context.get("coords")
    if not isinstance(raw, dict):
        return None
    try:
        lat, lon = float(raw.get("lat")), float(raw.get("lon"))
    except (TypeError, ValueError):
        return None
    if -90 <= lat <= 90 and -180 <= lon <= 180:
        return {"lat": lat, "lon": lon}
    return None


# ============================================================
# PHARMACY DATABASE SEARCH FUNCTIONS
# ============================================================
async def fetch_pharmacy_medicines(medicine_name: str):
    """Calls Node.js backend to find medicine prices & stock across pharmacies"""
    try:
        async with httpx.AsyncClient() as client:
            response = await client.get(
                f"http://localhost:5000/api/medicines/compare/{medicine_name}",
                timeout=5.0
            )
            if response.status_code == 200:
                data = response.json()
                if data.get("success") and data.get("totalPharmacies", 0) > 0:
                    return data
    except Exception as e:
        print(f"[DEBUG] Pharmacy DB search failed: {e}")
    return None


def extract_medicine_name(message: str):
    """Simple keyword extractor - finds medicine name in questions"""
    msg = message.lower()
    
    # Patterns: "where can i find/order/get/buy panadol", "which pharmacy has brufen", etc.
    patterns = [
        r'where\s+(?:can\s+i\s+)?(?:find|get|buy|order)\s+([a-zA-Z\s]+?)(?:\?|$|\s+in|\s+at|\s+near|\s+from)',
        r'which\s+pharmacy\s+(?:has|have)\s+([a-zA-Z\s]+?)(?:\?|$|\s+in|\s+at)',
        r'do\s+you\s+have\s+([a-zA-Z\s]+?)(?:\?|$)',
        r'(?:find|get|buy|order)\s+([a-zA-Z\s]+?)(?:\?|$|\s+near|\s+in|\s+from)',
        r'i\s+(?:want|need)\s+(?:to\s+)?(?:find|get|buy|order)\s+([a-zA-Z\s]+?)(?:\?|$)',
    ]
    
    for pattern in patterns:
        match = re.search(pattern, msg)
        if match:
            name = match.group(1).strip()
            if len(name) > 2:
                return name.title()
    
    return None


def format_pharmacy_response(db_data: dict) -> str:
    """
    Smart Summary format:
    - 1-3 pharmacies: Show all with full details
    - 4+ pharmacies: Show best pick + top 3 + "X more available"
    """
    medicine = db_data.get("medicineName", "Medicine")
    total = db_data.get("totalPharmacies", 0)
    cheapest = db_data.get("cheapest")
    results = db_data.get("data", [])
    
    if total == 0:
        return f"Sorry, I couldn't find {medicine} in any pharmacy right now."
    
    lines = []
    
    # ===== BEST PICK (Always shown first) =====
    if cheapest and results:
        best_pharma = results[0].get("pharmacy", {})
        best_name = best_pharma.get("pharmacyName", "Unknown Pharmacy")
        best_med = results[0].get("medicines", [{}])[0]
        best_price = best_med.get("price", "N/A")
        best_stock = best_med.get("stockStatus", "Unknown")
        best_rx = "⚕️ Prescription needed" if best_med.get("prescriptionRequired") else "✅ No prescription needed"
        
        lines.append("💡 Best Option")
        lines.append(f"🏥 {best_name}")
        lines.append(f"💰 Rs. {best_price}  |  📦 {best_stock}  |  {best_rx}")
        lines.append("")
    
    # ===== 1-3 PHARMACIES: Show all details =====
    if total <= 3:
        if total > 1:
            lines.append(f"📋 All {total} pharmacies:")
        else:
            lines.append("📋 Pharmacy details:")
        
        for i, item in enumerate(results, 1):
            pharma = item.get("pharmacy", {})
            pharma_name = pharma.get("pharmacyName", "Unknown Pharmacy")
            meds = item.get("medicines", [])
            
            if meds:
                med = meds[0]
                price = med.get("price", "N/A")
                stock = med.get("stockStatus", "Unknown")
                rx = "⚕️ Prescription needed" if med.get("prescriptionRequired") else "✅ No prescription needed"
                
                lines.append(f"{i}. 🏥 {pharma_name}")
                lines.append(f"   💰 Rs. {price}  |  📦 {stock}  |  {rx}")
                lines.append("")
    
    # ===== 4+ PHARMACIES: Top 3 + summary =====
    else:
        lines.append("📊 Top 3 cheapest:")
        
        for i, item in enumerate(results[:3], 1):
            pharma = item.get("pharmacy", {})
            pharma_name = pharma.get("pharmacyName", "Unknown Pharmacy")
            meds = item.get("medicines", [])
            
            if meds:
                med = meds[0]
                price = med.get("price", "N/A")
                stock = med.get("stockStatus", "Unknown")
                lines.append(f"   {i}. {pharma_name} — Rs. {price} ({stock})")
        
        remaining = total - 3
        if remaining > 0:
            # Find price range of remaining
            remaining_prices = []
            for item in results[3:]:
                meds = item.get("medicines", [])
                if meds:
                    remaining_prices.append(meds[0].get("price", 0))
            
            if remaining_prices:
                min_r = min(remaining_prices)
                max_r = max(remaining_prices)
                lines.append("")
                lines.append(f"🔽 {remaining} more pharmacy(s) available (Rs. {min_r} - Rs. {max_r})")
                lines.append("   Ask me to show all if you want to compare every option!")
    
    return "\n".join(lines)

# ============================================================
# SMART PARSER
# ============================================================
def extract_json_from_text(text: str) -> Optional[dict]:
    if not text:
        return None
    text = re.sub(r'```json\s*', '', text)
    text = re.sub(r'```\s*', '', text)
    text = text.strip()
    try:
        start = text.index('{')
        end = text.rindex('}') + 1
        return json.loads(text[start:end])
    except (ValueError, json.JSONDecodeError):
        pass
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass
    return None

def is_daily_quota_exhausted(error_text: str) -> bool:
    error_lower = error_text.lower()
    return "limit: 0" in error_text or ("quota exceeded" in error_lower and "perday" in error_lower)

# ============================================================
# ESSENTIALS EXTRACTOR (OCR Fallback)
# ============================================================
def extract_essentials_from_ocr(text: str) -> dict:
    lines = text.split('\n')
    medicines = []
    diseases = []
    frequency = []
    warnings = []
    
    disease_keywords = ['hypertension', 'high blood pressure', 'diabetes', 'cholesterol', 
                       'high cholesterol', 'infection', 'fever', 'pain', 'headache', 
                       'thyroid', 'anxiety', 'depression', 'asthma', 'cold', 'cough']
    
    freq_keywords = ['once', 'twice', 'thrice', 'daily', 'weekly', 'every', 'hour',
                      'morning', 'night', 'evening', 'before food', 'after food', 'od', 'bd', 'tds']
    
    warn_keywords = ['warning', 'caution', 'alert', 'doctor', 'consult', 'pharmacist', 
                    'side effect', 'pregnancy', 'overdose', 'alcohol']
    
    med_units = ['mg', 'ml', 'mcg', 'g', 'tablet', 'tablets', 'capsule', 'capsules',
                 'syrup', 'drops', 'injection', 'units']
    
    for raw_line in lines:
        line = raw_line.strip()
        if not line:
            continue
        line_lower = line.lower()
        
        if any(w in line_lower for w in warn_keywords):
            warnings.append(line)
        elif any(f in line_lower for f in freq_keywords):
            frequency.append(line)
        elif any(d in line_lower for d in disease_keywords):
            diseases.append(line)
        elif any(unit in line_lower for unit in med_units):
            medicines.append(line)
    
    return {"medicines": medicines, "diseases": diseases, "frequency": frequency, "warnings": warnings}

def build_prescription_summary(essentials: dict, raw_text: str) -> str:
    parts = []
    if essentials["diseases"]:
        parts.append(f"Condition: {', '.join(essentials['diseases'][:2])}")
    if essentials["medicines"]:
        parts.append(f"Medications: {', '.join(essentials['medicines'][:3])}")
    if essentials["frequency"]:
        parts.append(f"Schedule: {', '.join(essentials['frequency'][:2])}")
    if parts:
        return " | ".join(parts)
    clean_lines = [l for l in raw_text.split('\n') if len(l.strip()) > 3]
    return " | ".join(clean_lines[:3]) if clean_lines else "Prescription text extracted."

# ============================================================
# DEEPSEEK CALL FUNCTION
# ============================================================
DEEPSEEK_URL = "https://api.deepseek.com/chat/completions"

async def call_deepseek(messages: list, max_tokens: int = 512, temperature: float = 0.3) -> Optional[str]:
    """
    Calls the DeepSeek chat completions API directly via httpx.
    Returns the assistant reply text, or None on failure.
    """
    if not DEEPSEEK_AVAILABLE:
        return None
    try:
        payload = {
            "model": "deepseek-chat",
            "messages": messages,
            "max_tokens": max_tokens,
            "temperature": temperature,
            "stream": False,
        }
        async with httpx.AsyncClient(timeout=30.0) as client:
            response = await client.post(
                DEEPSEEK_URL,
                headers={
                    "Authorization": f"Bearer {settings.DEEPSEEK_API_KEY}",
                    "Content-Type": "application/json",
                },
                json=payload,
            )
            if response.status_code == 200:
                data = response.json()
                content = data.get("choices", [{}])[0].get("message", {}).get("content")
                if content:
                    return content.strip()
            else:
                print(f"[DEBUG] DeepSeek HTTP {response.status_code}: {str(response.text)[:100]}")
    except Exception as e:
        print(f"[DEBUG] DeepSeek failed: {str(e)[:100]}")
    return None

async def call_deepseek_async(message: str, system_prompt: str, timeout: float = 6.0) -> Optional[str]:
    """
    Async DeepSeek call — accepts a single user message + system prompt.
    Uses httpx.AsyncClient directly with the given timeout.
    """
    if not DEEPSEEK_AVAILABLE:
        return None
    try:
        payload = {
            "model": "deepseek-chat",
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": message}
            ],
            "max_tokens": 512,
            "temperature": 0.3,
            "stream": False,
        }
        async with httpx.AsyncClient(timeout=timeout) as client:
            response = await client.post(
                DEEPSEEK_URL,
                headers={
                    "Authorization": f"Bearer {settings.DEEPSEEK_API_KEY}",
                    "Content-Type": "application/json",
                },
                json=payload,
            )
            if response.status_code == 200:
                data = response.json()
                content = data.get("choices", [{}])[0].get("message", {}).get("content")
                if content:
                    return content.strip()
            else:
                print(f"[DEBUG] DeepSeek HTTP {response.status_code}: {str(response.text)[:100]}")
    except Exception as e:
        print(f"[DEBUG] DeepSeek failed: {str(e)[:100]}")
    return None

# ============================================================
# SAMBANOVA CLIENT SETUP
# ============================================================
SAMBANOVA_API_KEY = os.getenv("SAMBANOVA_API_KEY") or getattr(settings, 'SAMBANOVA_API_KEY', None)
sambanova_available = bool(SAMBANOVA_API_KEY)
if sambanova_available:
    print("✅ SambaNova client ready")
else:
    print("⚠️ SambaNova API key not found")

SAMBANOVA_URL = "https://api.sambanova.ai/v1/chat/completions"

# Backup for Gemini. The model id is checked against OpenRouter's live
# catalogue by check_ai_models.py — run that before changing it.
OPENROUTER_API_KEY = os.getenv("OPENROUTER_API_KEY") or getattr(settings, 'OPENROUTER_API_KEY', None)
openrouter_available = bool(OPENROUTER_API_KEY)
OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"
OPENROUTER_MODEL = "mistralai/mistral-small-3.2-24b-instruct"

# ============================================================
# ASYNC API WRAPPERS (Parallel Race)
# ============================================================
async def call_groq_async(message: str, system_prompt: str) -> Optional[str]:
    """Async wrapper for Groq sync client"""
    if not groq_client or not GROQ_AVAILABLE:
        return None
    try:
        loop = asyncio.get_event_loop()
        response = await loop.run_in_executor(
            None,
            lambda: groq_client.chat.completions.create(
                model="llama-3.3-70b-versatile",
                messages=[
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": message}
                ],
                max_tokens=500,
                temperature=0.3
            )
        )
        return response.choices[0].message.content.strip()
    except Exception as e:
        print(f"[DEBUG] Groq failed: {str(e)[:100]}")
        return None

async def call_gemini_async(message: str, system_prompt: str) -> Optional[str]:
    """Async wrapper for Gemini"""
    if not gemini_client or not GEMINI_AVAILABLE:
        return None
    try:
        prompt = f"{system_prompt}\n\nUser: {message}\n\nPharmaBot:"
        loop = asyncio.get_event_loop()
        for model_name in MODELS_TO_TRY:
            try:
                # Offload the blocking sync call to a thread so it does NOT
                # block the event loop and starve Groq/DeepSeek in the race.
                response = await loop.run_in_executor(
                    None,
                    lambda m=model_name: gemini_client.models.generate_content(
                        model=m,
                        contents=prompt,
                        # 2.5-class models count their own reasoning against
                        # this budget, so 500 left almost nothing for the
                        # answer and Roman Urdu replies were cut mid-word.
                        config=types.GenerateContentConfig(temperature=0.2, max_output_tokens=1000, top_p=0.9)
                    )
                )
                ai_reply = response.text.strip() if response and response.text else None
                if ai_reply:
                    print(f"[DEBUG] Gemini success with {model_name}")
                    return ai_reply
            except Exception as e:
                error_str = str(e)
                if is_daily_quota_exhausted(error_str):
                    print(f"[DEBUG] Gemini {model_name} quota dead")
                    break
                if "429" in error_str or "quota" in error_str.lower():
                    await asyncio.sleep(0.5)
                    continue
        return None
    except Exception as e:
        print(f"[DEBUG] Gemini error: {e}")
        return None

async def call_openrouter_async(message: str, system_prompt: str, timeout: float = 20.0) -> Optional[str]:
    """
    Call OpenRouter (OpenAI-compatible). This is the backup for Gemini, and
    deliberately a different vendor so one outage cannot take both down.

    On the model choice — the lesson from Groq, whose hardcoded model was
    silently decommissioned and returned 404 on every call:
      * verified against OpenRouter's live catalogue before being wired in;
      * NOT a reasoning model. A reasoning model spends `max_tokens` on its
        own thinking and returns an empty or half-finished answer — that is
        exactly the truncation this release had to fix on Gemini;
      * checked to actually mirror Roman Urdu AND English. Several cheaper
        models replied in the wrong language, or in Urdu script.
    """
    if not openrouter_available:
        return None
    try:
        payload = {
            "model": OPENROUTER_MODEL,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": message}
            ],
            "max_tokens": 1000,
            "temperature": 0.3,
            "stream": False
        }
        async with httpx.AsyncClient(timeout=timeout) as client:
            response = await client.post(
                OPENROUTER_URL,
                headers={
                    "Authorization": f"Bearer {OPENROUTER_API_KEY}",
                    "Content-Type": "application/json"
                },
                json=payload
            )
            response.raise_for_status()
            data = response.json()
            content = data.get("choices", [{}])[0].get("message", {}).get("content")
            if content:
                return content.strip()
    except Exception as e:
        print(f"[DEBUG] OpenRouter failed: {str(e)[:100]}")
    return None

async def call_sambanova_async(message: str, system_prompt: str, timeout: float = 7.0) -> Optional[str]:
    """Call SambaNova API (OpenAI-compatible)"""
    if not sambanova_available:
        return None
    try:
        payload = {
            "model": "Meta-Llama-3.3-70B-Instruct",
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": message}
            ],
            "max_tokens": 512,
            "temperature": 0.3,
            "stream": False
        }
        async with httpx.AsyncClient(timeout=timeout) as client:
            response = await client.post(
                SAMBANOVA_URL,
                headers={
                    "Authorization": f"Bearer {SAMBANOVA_API_KEY}",
                    "Content-Type": "application/json"
                },
                json=payload
            )
            response.raise_for_status()
            data = response.json()
            content = data.get("choices", [{}])[0].get("message", {}).get("content")
            if content:
                return content.strip()
    except Exception as e:
        print(f"[DEBUG] SambaNova failed: {str(e)[:100]}")
    return None

# ============================================================
# MULTI-API CHAT FUNCTION
# ============================================================
async def get_chat_response(message: str, lang: str = "en") -> tuple[str, bool]:
    """
    3-Layer Architecture:
    1. Vague symptom check (ask for details)
    2. Cache (exact match, instant)
    3. Medicine Wall (blocks non-medical)
    4. Parallel APIs (Groq + Gemini + SambaNova) — race, return first success

    `lang` is what the caller already detected for this message, and only
    picks which canned reply to use. The model is told to mirror the
    customer's language itself, so nothing is passed to it.
    """
    # The catalogue's own prompt, so the rules live with the data they
    # describe rather than in a second copy in code.
    system_prompt = knowledge.system_prompt

    # ===== LAYER 1: VAGUE SYMPTOM CHECK =====
    if is_vague_symptom(message):
        print("[DEBUG] Vague symptom detected — asking for specifics")
        return (VAGUE_SYMPTOM_RESPONSE_UR if lang == "ur" else VAGUE_SYMPTOM_RESPONSE), True

    # ===== LAYER 2: CACHE =====
    cached = check_cache(message)
    if cached:
        print("[DEBUG] Cache hit — instant response")
        return cached, True

    # ===== LAYER 3: MEDICINE WALL =====
    if not is_medical_question(message):
        print("[DEBUG] Medicine wall blocked non-medical question")
        return (WALL_REDIRECT_UR if lang == "ur" else WALL_REDIRECT), True
    
    # ===== LAYER 4: PARALLEL RACE =====
    print("[DEBUG] Racing APIs...")
    
    tasks = {
        "groq": asyncio.create_task(call_groq_async(message, system_prompt)),
        "gemini": asyncio.create_task(call_gemini_async(message, system_prompt)),
        "openrouter": asyncio.create_task(call_openrouter_async(message, system_prompt)),
        "sambanova": asyncio.create_task(call_sambanova_async(message, system_prompt, timeout=7)),
    }
    
    pending = set(tasks.values())
    
    while pending:
        done, pending = await asyncio.wait(pending, return_when=asyncio.FIRST_COMPLETED)
        
        for task in done:
            name = next(k for k, v in tasks.items() if v is task)
            try:
                result = task.result()
                if result and len(result) > 10:
                    print(f"[DEBUG] Chat success with {name}")
                    for p in pending:
                        p.cancel()
                    return result, True
            except Exception as e:
                print(f"[DEBUG] {name} error: {str(e)[:80]}")
    
    # ALL FAILED — the third canned reply that reaches a customer without
    # passing through the model, so it needs the same translation as the other
    # two above.
    if lang == "ur":
        return "Abhi rabta nahi ho pa raha. Aap poochh sakte hain: 'Panadol kahan milega?' ya 'Augmentin ki sab se sasti qeemat'.", False
    return "I'm having trouble connecting. Try asking 'Where can I get Panadol?' or 'Best deals for Augmentin near me'.", False

# ============================================================
# MULTI-API PRESCRIPTION ANALYSIS FUNCTION
# ============================================================
async def get_prescription_analysis(extracted_text: str) -> tuple[Optional[dict], bool]:
    """
    Parallel API calls for prescription analysis
    Groq + Gemini + SambaNova — race, return first success
    """
    prompt = f"""You are PharmaBot. Analyze this prescription text:

PRESCRIPTION TEXT:
{extracted_text}

Respond ONLY in this exact JSON format:
{{
    "medicines": ["Medicine Name - Potency - Timing"],
    "warnings": ["Warning 1"],
    "summary": "Brief professional summary including condition, medications, dosage, and duration."
}}"""
    
    system_prompt = "You are a medical prescription analyzer. Return only JSON."
    
    ai_analysis = None
    used_ai = False
    
    # ===== PARALLEL RACE (with overall 10s timeout) =====
    try:
        async def _race_prescription():
            tasks = {
                "groq": asyncio.create_task(call_groq_async(prompt, system_prompt)),
                "gemini": asyncio.create_task(call_gemini_async(prompt, system_prompt)),
                "sambanova": asyncio.create_task(call_sambanova_async(prompt, system_prompt, timeout=8)),
            }
            
            pending = set(tasks.values())
            
            while pending:
                done, pending = await asyncio.wait(pending, return_when=asyncio.FIRST_COMPLETED)
                
                for task in done:
                    name = next(k for k, v in tasks.items() if v is task)
                    try:
                        result = task.result()
                        if result and len(result) > 20:
                            print(f"[DEBUG] Prescription success with {name}")
                            for p in pending:
                                p.cancel()
                            return result
                    except Exception as e:
                        print(f"[DEBUG] {name} prescription error: {str(e)[:80]}")
            
            return None
        
        ai_result = await asyncio.wait_for(_race_prescription(), timeout=10)
        if ai_result:
            ai_analysis = ai_result
            used_ai = True
    except asyncio.TimeoutError:
        print("[DEBUG] Prescription race timed out after 10s")
    
    # Parse JSON (keep existing parser logic)
    if ai_analysis:
        parsed = extract_json_from_text(ai_analysis)
        if parsed:
            return parsed, used_ai
        
        # Plain text fallback (keep existing logic)
        clean_text = re.sub(r'```\w*\s*', '', ai_analysis).replace('```', '').strip()
        lines = clean_text.split('\n')
        medicines = []
        warnings_list = []
        summary_parts = []
        
        for line in lines:
            line = line.strip()
            if not line or line in ['{', '}', '']:
                continue
            if any(unit in line.lower() for unit in ['mg', 'ml', 'mcg', 'g', 'tablet', 'capsule', 'syrup', 'drops', 'injection']):
                medicines.append(line.lstrip('- *•').strip())
            elif any(w in line.lower() for w in ['warning', 'caution', 'alert', 'doctor', 'consult', 'pharmacist', 'side effect']):
                warnings_list.append(line.lstrip('- *•').strip())
            else:
                summary_parts.append(line)
        
        return {
            "medicines": medicines,
            "warnings": warnings_list,
            "summary": ' '.join(summary_parts) if summary_parts else clean_text[:200]
        }, used_ai
    
    return None, False

# ============================================================
# ENDPOINTS
# ============================================================

@app.get("/")
def health_check():
    return {
        "status": "MedZone AI Backend running with Multi-API Fallback!",
        "version": "3.0.0",
        "apis": {
            "gemini": gemini_client is not None,
            "groq": groq_client is not None,
            "deepseek": DEEPSEEK_AVAILABLE,
            "sambanova": sambanova_available,
            "openrouter": openrouter_available
        },
        "cache_entries": len(MEDICAL_CACHE),
        "ocr_ready": OCR_AVAILABLE
    }

@app.post("/api/chat", response_model=ChatResponse)
async def chat_endpoint(request: Request):
    try:
        payload = await request.json()
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Invalid JSON body: {e}")

    message = payload.get("message") if isinstance(payload, dict) else None
    if not message or not isinstance(message, str):
        raise HTTPException(status_code=422, detail="Field 'message' is required and must be a string.")
    if len(message) > 2000:
        raise HTTPException(status_code=422, detail="Message must not exceed 2,000 characters.")

    # ========== MEDICINE DEALS CONTEXT ==========
    # If the frontend sends a pre-calculated "medicine_deals" context,
    # format those EXACT numbers — no AI calculation needed.
    context = payload.get("context") if isinstance(payload, dict) else None
    if context and context.get("type") == "medicine_deals":
        medicine = context.get("medicine", "medicine")
        ranked = context.get("rankedPharmacies", [])

        if not ranked:
            prompt = (
                f"The user asked about '{medicine}'. No pharmacies currently have it in stock. "
                "Respond helpfully: tell them no pharmacy has it right now, suggest checking back "
                "later or asking a pharmacist to order it. Keep it under 4 lines."
            )
        else:
            lines = [
                f"User asked about '{medicine}'. Here are the ranked pharmacy deals "
                "(use these EXACT numbers — do not make anything up):"
            ]
            medals = ["🥇", "🥈", "🥉", "4️⃣"]
            for i, p in enumerate(ranked[:4]):
                tag = " — BEST DEAL" if i == 0 else ""
                lines.append(
                    f"{medals[i]} {p.get('pharmacyName', 'Unknown')}{tag}: "
                    f"Price Rs {p.get('price')}, Fuel Rs {p.get('fuelCost')} "
                    f"({p.get('distanceKm')} km, ~{p.get('timeMinutes')} min), "
                    f"Total Rs {p.get('effectiveCost')}. "
                    f"Address: {p.get('address', 'N/A')}. "
                    f"Hours: {p.get('openingTime', '9:00 AM')} - {p.get('closingTime', '11:00 PM')}."
                )
            lines.append(
                "Format your reply: use these EXACT numbers, explain WHY #1 is best "
                "(e.g. closest, so fuel cost is lowest), mention fuel is estimated at "
                "Rs 10/km, keep the response under 8 lines, and end with: "
                "\"Click 'Chat' on any pharmacy card to talk to the pharmacist!\""
            )
            prompt = "\n".join(lines)

        ai_reply, used_ai = await get_chat_response(prompt)
        return ChatResponse(
            reply=ai_reply,
            type="MEDICINE_DEALS",
            follow_up_needed=True
        )
    # ========== END MEDICINE DEALS ==========

    # ========== PRE-AI LAYER ==========
    # Answers everything it can from the MedZone data files before an AI call
    # is spent, in the order the knowledge base specifies: emergency first,
    # then the existing guardrails, refusals, Q&A, and the medicine flow.
    session_id = payload.get("session_id") if isinstance(payload, dict) else None
    state = conversations.get(session_id)
    # A bare medicine name or a tapped button carries no language of its own,
    # so it inherits the one the conversation is already in.
    lang = knowledge.detect_language(message) or state.get("language") or "en"

    def save_state(new_state: dict) -> None:
        conversations.save(session_id, {**blank_state(), **new_state, "language": lang})

    # Reset BEFORE anything else runs. Only the medicine flow below moves the
    # stage forward, so every other exit — an emergency, a guardrail, a
    # refusal, the AI, an exception — leaves the customer back at idle
    # instead of stuck waiting for a brand choice that will never come.
    save_state({})

    emergency = knowledge.match_emergency(message)
    if emergency:
        return ChatResponse(
            reply=knowledge.answer(emergency, lang),
            type="CRITICAL_REFERRAL",
            follow_up_needed=False,
            language=lang,
            stage="idle",
        )
    # ========== END EMERGENCY ==========

    # Guardrails check
    input_check = guardrails.scan_input(message)
    if not input_check.get("allowed", False):
        return ChatResponse(
            reply=input_check.get("response", "Request blocked by guardrails."),
            type=input_check.get("type", "ERROR"),
            follow_up_needed=False
        )

    refusal = knowledge.match_refusal(message)
    if refusal:
        return ChatResponse(
            reply=knowledge.answer(refusal, lang),
            type="REFUSAL",
            follow_up_needed=False,
            language=lang,
            stage="idle",
        )

    # Q&A answers, then salt -> brand -> pharmacy. No AI call on any of it.
    flow = await product_flow.run(message, lang, state, _coords_from(context))
    if flow:
        response, new_state = flow
        save_state(new_state)
        return ChatResponse(follow_up_needed=True, **response)
    # ========== END PRE-AI LAYER ==========

    # ========== PHARMACY MEDICINE SEARCH ==========
    medicine_name = extract_medicine_name(message)
    if medicine_name:
        db_result = await fetch_pharmacy_medicines(medicine_name)
        if db_result:
            return ChatResponse(
                reply=format_pharmacy_response(db_result),
                type="PHARMACY_SEARCH",
                follow_up_needed=True,
                language=lang,
            )
    # ========== END PHARMACY SEARCH ==========

    # Multi-API chat
    ai_reply, used_ai = await get_chat_response(message, lang)
    output_check = guardrails.scan_output(ai_reply)
    if not output_check.get("allowed", False):
        ai_reply = output_check["safe_response"]
    
    return ChatResponse(
        reply=ai_reply,
        type="OTC_ADVICE",
        follow_up_needed=True,
        language=lang,
    )

@app.post("/api/prescription-scan", response_model=PrescriptionResponse)
async def prescription_scan(file: UploadFile = File(...)):
    print(f"📎 Upload: {file.filename}, type={file.content_type}")
    
    if not file.content_type or not file.content_type.startswith('image/'):
        return PrescriptionResponse(
            extracted_text="",
            medicines=[],
            warnings=["Invalid file type. Please upload JPG or PNG."],
            summary="Upload failed.",
            type="ERROR"
        )
    
    if not OCR_AVAILABLE:
        return PrescriptionResponse(
            extracted_text="",
            medicines=[],
            warnings=["OCR not available. Install: pip install pytesseract Pillow"],
            summary="OCR offline.",
            type="ERROR"
        )
    
    try:
        image_bytes = await file.read(5 * 1024 * 1024 + 1)
        if len(image_bytes) > 5 * 1024 * 1024:
            return PrescriptionResponse(
                extracted_text="",
                medicines=[],
                warnings=["The image must be 5 MB or smaller."],
                summary="Upload failed.",
                type="ERROR"
            )
        image = Image.open(io.BytesIO(image_bytes))
        image.verify()
        image = Image.open(io.BytesIO(image_bytes))
        
        pytesseract.pytesseract.tesseract_cmd = r'C:\Program Files\Tesseract-OCR\tesseract.exe'
        extracted_text = pytesseract.image_to_string(image)
        
        print(f"📝 OCR: '{extracted_text[:100]}...'")
        
        if not extracted_text.strip():
            return PrescriptionResponse(
                extracted_text="",
                medicines=[],
                warnings=["No text found. Upload a clearer prescription photo."],
                summary="Could not read prescription.",
                type="ERROR"
            )
        
        # Multi-API analysis
        parsed, used_ai = await get_prescription_analysis(extracted_text)
        
        if parsed:
            return PrescriptionResponse(
                extracted_text=extracted_text,
                medicines=parsed.get("medicines", []) or [],
                warnings=parsed.get("warnings", []) or [],
                summary=parsed.get("summary", "Analysis complete.") or "No summary provided.",
                type="PRESCRIPTION_ANALYSIS"
            )
        
        # OCR fallback
        print("📎 Returning OCR fallback (all APIs failed)")
        essentials = extract_essentials_from_ocr(extracted_text)
        summary = build_prescription_summary(essentials, extracted_text)
        
        fallback_warnings = essentials["warnings"] if essentials["warnings"] else []
        fallback_warnings.append("AI analysis unavailable. Please consult your pharmacist before taking any medication.")
        
        return PrescriptionResponse(
            extracted_text=extracted_text,
            medicines=essentials["medicines"] if essentials["medicines"] else ["See extracted text for medication details"],
            warnings=fallback_warnings,
            summary=summary[:400],
            type="PRESCRIPTION_ANALYSIS"
        )
        
    except Exception as e:
        print(f"❌ Prescription scan error: {e}")
        import traceback
        traceback.print_exc()
        return PrescriptionResponse(
            extracted_text="",
            medicines=[],
            warnings=["Unable to process this image. Please upload a valid image and try again."],
            summary="Failed to process prescription.",
            type="ERROR"
        )

@app.post("/api/prescription/analyze")
async def analyze_prescription(file: UploadFile = File(...)):
    return await prescription_scan(file)

@app.post("/api/chat/upload-pdf")
async def upload_medical_pdf(file: UploadFile = File(...)):
    return {"status": "PDF uploaded", "filename": file.filename}

if __name__ == "__main__":
    import uvicorn
    port = int(os.getenv("PORT", 8000))
    uvicorn.run(app, host="0.0.0.0", port=port)