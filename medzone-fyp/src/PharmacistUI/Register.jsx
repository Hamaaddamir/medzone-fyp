import { useState } from "react";
import { useNavigate } from "react-router-dom";
import "./pharmacist.css";

function Register() {
  const navigate = useNavigate();

  // State for all input fields
  const [pharmacyName, setPharmacyName] = useState("");
  const [licenseNumber, setLicenseNumber] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [email, setEmail] = useState("");
  const [contactNumber, setContactNumber] = useState("");
  const [address, setAddress] = useState("");

  const handleSubmit = (e) => {
    e.preventDefault();

    // Simple validation
    if (!pharmacyName || !licenseNumber || !ownerName || !email || !contactNumber || !address) {
      alert("Please fill all fields");
      return;
    }

    // Here you can later call backend API to register pharmacist
    console.log("Pharmacist Registered:", {
      pharmacyName,
      licenseNumber,
      ownerName,
      email,
      contactNumber,
      address
    });

    // Navigate to Pending page
    navigate("/pharmacist/pending");
  };

  return (
    <div className="pharmacist-container">
      <div className="pharmacist-card">
        <h2>Pharmacist Registration</h2>

        <input
          type="text"
          placeholder="Pharmacy Name"
          value={pharmacyName}
          onChange={(e) => setPharmacyName(e.target.value)}
        />
        <input
          type="text"
          placeholder="License Number"
          value={licenseNumber}
          onChange={(e) => setLicenseNumber(e.target.value)}
        />
        <input
          type="text"
          placeholder="Owner Name"
          value={ownerName}
          onChange={(e) => setOwnerName(e.target.value)}
        />
        <input
          type="email"
          placeholder="Email Address"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <input
          type="text"
          placeholder="Contact Number"
          value={contactNumber}
          onChange={(e) => setContactNumber(e.target.value)}
        />
        <textarea
          placeholder="Pharmacy Address"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />

        <button onClick={handleSubmit}>Submit for Approval</button>
      </div>
    </div>
  );
}

export default Register;
