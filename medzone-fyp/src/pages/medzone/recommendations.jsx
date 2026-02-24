import { useLocation } from "react-router-dom";

import "./recommendations.css";

function Recommendations() {
  const location = useLocation();
  const symptom = location.state?.symptom;

  if (!symptom) {
    return <h2>No symptom provided</h2>;
  }

  // const results = salts.filter(
  //   item => item.symptom.toLowerCase() === symptom.toLowerCase()
  // );
  const results = []; // TODO: Fetch recommendations from backend

  return (
    <div className="recommendations">
      <h2>AI Recommendations for: {symptom}</h2>

      {results.length === 0 && (
        <p className="warning">
          No safe recommendations available. Please consult a doctor.
        </p>
      )}

      {results.map((item) => (
        <div className="recommend-card" key={item.id}>
          <h4>Salt: {item.saltName}</h4>
          <p><strong>Purpose:</strong> {item.purpose}</p>
          <p><strong>Dosage:</strong> {item.dosage}</p>
          <p><strong>Warning:</strong> {item.warning}</p>
        </div>
      ))}
    </div>
  );
}

export default Recommendations;
