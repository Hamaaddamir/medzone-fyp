import pytesseract
from PIL import Image
import io

# Set Tesseract path
pytesseract.pytesseract.tesseract_cmd = r'C:\Program Files\Tesseract-OCR\tesseract.exe'

# Create a simple test image with text
from PIL import Image, ImageDraw, ImageFont
img = Image.new('RGB', (400, 100), color='white')
d = ImageDraw.Draw(img)
d.text((10, 30), "Paracetamol 500mg\nAmoxicillin 250mg", fill='black')
img.save('test_prescription.png')

# Run OCR
print("Running OCR...")
text = pytesseract.image_to_string('test_prescription.png')
print(f"Extracted text: '{text}'")

if text.strip():
    print("✅ OCR IS WORKING!")
else:
    print("❌ OCR returned empty - Tesseract not reading text")