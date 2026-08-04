import requests

url = "http://127.0.0.1:8000/api/prescription-scan"

with open("test_rx.png", "rb") as f:
    files = {"file": ("test_rx.png", f, "image/png")}
    print("Uploading test prescription...")
    response = requests.post(url, files=files, timeout=60)
    print(f"Status: {response.status_code}")
    print(f"Response: {response.json()}")
    