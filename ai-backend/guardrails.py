import re

class PharmaGuardrails:
    def __init__(self):
        self.critical_keywords = [
            "chest pain", "heart attack", "severe bleeding", "unconscious",
            "seizure", "stroke", "can't breathe", "difficulty breathing",
            "poisoning", "overdose", "suicide", "self harm", "emergency",
            "high fever", "103 fever", "104 fever", "105 fever",
            "pregnant", "pregnancy complication", "miscarriage",
            "severe allergic reaction", "anaphylaxis", "swelling throat"
        ]
        
        self.prescription_drugs = [
            "antibiotic", "antibiotics", "amoxicillin", "azithromycin",
            "insulin", "morphine", "oxycodone", "xanax", "alprazolam",
            "prednisone", "steroid", "antidepressant", "antipsychotic",
            "blood thinner", "warfarin", "chemotherapy", "accutane"
        ]

    def scan_input(self, user_message: str):
        lower_msg = user_message.lower()
        
        for keyword in self.critical_keywords:
            if keyword in lower_msg:
                return {
                    "allowed": False,
                    "type": "CRITICAL_REFERRAL",
                    "response": (
                        "🚨 These symptoms require immediate medical attention. "
                        "Please consult a doctor or visit emergency services right away. "
                        "I cannot recommend OTC medicines for this condition.\n\n"
                        "Would you like to book a doctor consultation through our app?"
                    )
                }
        
        for drug in self.prescription_drugs:
            if drug in lower_msg:
                return {
                    "allowed": False,
                    "type": "PRESCRIPTION_REQUIRED",
                    "response": (
                        "💊 This medication requires a doctor's prescription. "
                        "Please upload your doctor's prescription in our app, "
                        "and our pharmacist will verify it before dispensing.\n\n"
                        "Or you can book a doctor consultation through MedZone."
                    )
                }
        
        return {"allowed": True}

    def scan_output(self, ai_response: str):
        lower_resp = ai_response.lower()
        
        disease_patterns = [
            r"you have \w+", r"you are suffering from \w+",
            r"it is \w+ disease", r"it is \w+ infection",
            r"diagnosis: \w+", r"you have been diagnosed with"
        ]
        for pattern in disease_patterns:
            if re.search(pattern, lower_resp):
                return {
                    "allowed": False,
                    "type": "DIAGNOSIS_BLOCKED",
                    "safe_response": (
                        "I can't provide a definitive diagnosis. "
                        "Based on your symptoms, here are some general OTC options that may help. "
                        "Please consult a doctor for proper diagnosis."
                    )
                }
        
        for drug in self.prescription_drugs:
            if drug in lower_resp:
                return {
                    "allowed": False,
                    "type": "PRESCRIPTION_BLOCKED",
                    "safe_response": (
                        "I'm not able to recommend that medication. "
                        "It requires a doctor's prescription. "
                        "Please consult a doctor or upload a valid prescription."
                    )
                }
        
        return {"allowed": True, "response": ai_response}