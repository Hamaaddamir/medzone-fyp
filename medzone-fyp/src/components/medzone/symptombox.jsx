import { useState } from "react";
import { useNavigate } from "react-router-dom";
import "./symptombox.css";

function SymptomBox() {
  const [symptom, setSymptom] = useState("");
  const navigate = useNavigate();

  const handleSearch = () => {
    if (!symptom.trim()) return;

   navigate("/medzone/recommendations", {
  state: { symptom }
});

  };

  return (
    <div className="symptom-box">
      <h3>Describe your symptom:</h3>
      <input
        type="text"
        placeholder="Enter your symptom"
        value={symptom}
        onChange={(e) => setSymptom(e.target.value)}
      />

      <button onClick={handleSearch}>
        Search
      </button>
    </div>
  );
}

export default SymptomBox;
