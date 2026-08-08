import os
import re
import json
import io
import time
import asyncio
import httpx
from typing import Optional, List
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

# Try importing OpenRouter (uses OpenAI SDK)
try:
    from openai import OpenAI
    OPENROUTER_AVAILABLE = True
except ImportError:
    OPENROUTER_AVAILABLE = False
    print("⚠️ openai not installed. Run: pip install openai")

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
from prompts import get_pharma_system_prompt

app = FastAPI(
    title="MedZone AI Backend",
    description="Pharmacy AI Bot with Safety Guardrails - Multi-API Fallback",
    version="2.0.0"
)

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://localhost:5174",
        "http://localhost:5175",
        "http://localhost:3000",
        "http://127.0.0.1:5173",
        "http://127.0.0.1:5174",
        "http://127.0.0.1:5175"
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

guardrails = PharmaGuardrails()

# ============================================================
# MULTI-API CLIENT SETUP (Gemini + OpenRouter + Groq)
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

# 2. OpenRouter Client (Backup #1)
openrouter_client = None
if OPENROUTER_AVAILABLE and settings.OPENROUTER_API_KEY:
    try:
        openrouter_client = OpenAI(
            base_url="https://openrouter.ai/api/v1",
            api_key=settings.OPENROUTER_API_KEY
        )
        print("✅ OpenRouter client ready")
    except Exception as e:
        print(f"⚠️ OpenRouter init failed: {e}")

# 3. Groq Client (Backup #2 - Fastest)
groq_client = None
if GROQ_AVAILABLE and settings.GROQ_API_KEY:
    try:
        groq_client = Groq(api_key=settings.GROQ_API_KEY)
        print("✅ Groq client ready")
    except Exception as e:
        print(f"⚠️ Groq init failed: {e}")

# 4. DeepSeek Client (Backup #3) — uses plain HTTPS via httpx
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

class PrescriptionResponse(BaseModel):
    extracted_text: str
    medicines: List[str]
    warnings: List[str]
    summary: str
    type: str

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

# ============================================================
# MULTI-API CHAT FUNCTION
# ============================================================
async def get_chat_response(message: str) -> tuple[str, bool]:
    """
    Tries Gemini → OpenRouter → Groq → Fallback
    Returns: (reply_text, used_ai)
    """
    ai_reply = None
    used_ai = False
    
    # Try 1: Gemini
    if gemini_client and GEMINI_AVAILABLE:
        try:
            prompt = f"{get_pharma_system_prompt()}\n\nUser: {message}\n\nPharmaBot:"
            for model_name in MODELS_TO_TRY:
                try:
                    response = gemini_client.models.generate_content(
                        model=model_name,
                        contents=prompt,
                        config=types.GenerateContentConfig(temperature=0.2, max_output_tokens=500, top_p=0.9)
                    )
                    ai_reply = response.text.strip() if response and response.text else None
                    if ai_reply:
                        print(f"[DEBUG] Chat success with Gemini {model_name}")
                        used_ai = True
                        return ai_reply, used_ai
                except Exception as e:
                    error_str = str(e)
                    if is_daily_quota_exhausted(error_str):
                        print(f"[DEBUG] Gemini {model_name} quota dead")
                        break
                    if "429" in error_str or "quota" in error_str.lower():
                        await asyncio.sleep(1)
                        continue
        except Exception as e:
            print(f"[DEBUG] Gemini chat error: {e}")
    
    # Try 2: OpenRouter (Llama/DeepSeek)
    if not ai_reply and openrouter_client and OPENROUTER_AVAILABLE:
        try:
            response = openrouter_client.chat.completions.create(
                model="meta-llama/llama-3.3-70b-instruct:free",
                messages=[
                    {"role": "system", "content": get_pharma_system_prompt()},
                    {"role": "user", "content": message}
                ],
                max_tokens=500,
                temperature=0.3
            )
            ai_reply = response.choices[0].message.content.strip()
            if ai_reply:
                print("[DEBUG] Chat success with OpenRouter Llama")
                used_ai = True
                return ai_reply, used_ai
        except Exception as e:
            print(f"[DEBUG] OpenRouter failed: {str(e)[:100]}")
    
    # Try 3: DeepSeek
    if not ai_reply and DEEPSEEK_AVAILABLE:
        deepseek_reply = await call_deepseek(
            [
                {"role": "system", "content": get_pharma_system_prompt()},
                {"role": "user", "content": message}
            ],
            max_tokens=512,
            temperature=0.3
        )
        if deepseek_reply:
            print("[DEBUG] Chat success with DeepSeek")
            return deepseek_reply, True

    # Try 4: Groq (Fastest)
    if not ai_reply and groq_client and GROQ_AVAILABLE:
        try:
            response = groq_client.chat.completions.create(
                model="llama-3.3-70b-versatile",
                messages=[
                    {"role": "system", "content": get_pharma_system_prompt()},
                    {"role": "user", "content": message}
                ],
                max_tokens=500,
                temperature=0.3
            )
            ai_reply = response.choices[0].message.content.strip()
            if ai_reply:
                print("[DEBUG] Chat success with Groq Llama")
                used_ai = True
                return ai_reply, used_ai
        except Exception as e:
            print(f"[DEBUG] Groq failed: {str(e)[:100]}")
    
    # Fallback
    return "I'm currently processing your request. For headaches, Paracetamol 500mg helps. For fever, rest and hydration. Always consult a pharmacist for persistent symptoms.", False

# ============================================================
# MULTI-API PRESCRIPTION ANALYSIS FUNCTION
# ============================================================
async def get_prescription_analysis(extracted_text: str) -> tuple[Optional[dict], bool]:
    """
    Tries Gemini → OpenRouter → Groq → None
    Returns: (parsed_dict_or_None, used_ai)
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
    
    ai_analysis = None
    used_ai = False
    
    # Try 1: Gemini
    if gemini_doc_client and GEMINI_AVAILABLE:
        try:
            for model_name in MODELS_TO_TRY:
                try:
                    response = gemini_doc_client.models.generate_content(
                        model=model_name,
                        contents=prompt,
                        config=types.GenerateContentConfig(temperature=0.1, max_output_tokens=800)
                    )
                    ai_analysis = response.text.strip() if response and response.text else None
                    if ai_analysis:
                        print(f"[DEBUG] Prescription success with Gemini {model_name}")
                        used_ai = True
                        break
                except Exception as e:
                    error_str = str(e)
                    if is_daily_quota_exhausted(error_str):
                        print(f"[DEBUG] Gemini {model_name} quota dead")
                        break
                    if "429" in error_str or "quota" in error_str.lower():
                        await asyncio.sleep(1)
                        continue
        except Exception as e:
            print(f"[DEBUG] Gemini prescription error: {e}")
    
    # Try 2: OpenRouter
    if not ai_analysis and openrouter_client and OPENROUTER_AVAILABLE:
        try:
            response = openrouter_client.chat.completions.create(
                model="meta-llama/llama-3.2-11b-vision-instruct:free",
                messages=[
                    {"role": "system", "content": "You are a medical prescription analyzer. Return only JSON."},
                    {"role": "user", "content": prompt}
                ],
                max_tokens=800,
                temperature=0.1
            )
            ai_analysis = response.choices[0].message.content.strip()
            if ai_analysis:
                print("[DEBUG] Prescription success with OpenRouter")
                used_ai = True
        except Exception as e:
            print(f"[DEBUG] OpenRouter failed: {str(e)[:100]}")
    
    # Try 3: DeepSeek
    if not ai_analysis and DEEPSEEK_AVAILABLE:
        deepseek_analysis = await call_deepseek(
            [
                {"role": "system", "content": "You are a medical prescription analyzer. Return only JSON."},
                {"role": "user", "content": prompt}
            ],
            max_tokens=800,
            temperature=0.1
        )
        if deepseek_analysis:
            print("[DEBUG] Prescription success with DeepSeek")
            ai_analysis = deepseek_analysis
            used_ai = True

    # Try 4: Groq
    if not ai_analysis and groq_client and GROQ_AVAILABLE:
        try:
            response = groq_client.chat.completions.create(
                model="llama-3.2-11b-vision-preview",
                messages=[
                    {"role": "system", "content": "You are a medical prescription analyzer. Return only JSON."},
                    {"role": "user", "content": prompt}
                ],
                max_tokens=800,
                temperature=0.1
            )
            ai_analysis = response.choices[0].message.content.strip()
            if ai_analysis:
                print("[DEBUG] Prescription success with Groq")
                used_ai = True
        except Exception as e:
            print(f"[DEBUG] Groq failed: {str(e)[:100]}")
    
    # Parse JSON
    if ai_analysis:
        parsed = extract_json_from_text(ai_analysis)
        if parsed:
            return parsed, used_ai
        
        # Plain text fallback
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
        "version": "2.0.0",
        "apis": {
            "gemini": gemini_client is not None,
            "openrouter": openrouter_client is not None,
            "deepseek": DEEPSEEK_AVAILABLE,
            "groq": groq_client is not None
        },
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

    # Guardrails check
    input_check = guardrails.scan_input(message)
    if not input_check.get("allowed", False):
        return ChatResponse(
            reply=input_check.get("response", "Request blocked by guardrails."),
            type=input_check.get("type", "ERROR"),
            follow_up_needed=False
        )

    # ========== PHARMACY MEDICINE SEARCH ==========
    medicine_name = extract_medicine_name(message)
    if medicine_name:
        db_result = await fetch_pharmacy_medicines(medicine_name)
        if db_result:
            return ChatResponse(
                reply=format_pharmacy_response(db_result),
                type="PHARMACY_SEARCH",
                follow_up_needed=True
            )
    # ========== END PHARMACY SEARCH ==========

    # Multi-API chat
    ai_reply, used_ai = await get_chat_response(message)
    output_check = guardrails.scan_output(ai_reply)
    if not output_check.get("allowed", False):
        ai_reply = output_check["safe_response"]
    
    return ChatResponse(
        reply=ai_reply,
        type="OTC_ADVICE",
        follow_up_needed=True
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
    uvicorn.run(app, host="0.0.0.0", port=8000)
