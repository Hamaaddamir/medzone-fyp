import { useNavigate } from "react-router-dom";
import "./pharmacist.css";

function Subscription() {
  const navigate = useNavigate();

  const handleContinue = (plan) => {
    // You can use 'plan' later for backend payment processing
    console.log("Selected Plan:", plan);
    navigate("/pharmacist/dashboard");
  };

  return (
    <div className="pharmacist-container">
      <h2>Select Subscription Plan</h2>
      <div className="subscription-cards">
        <div className="subscription-card">
          <h3>3 Months Plan</h3>
          <p>Limited Listings</p>
          <p>Price: 3,000 Rs</p>
          <button onClick={() => handleContinue("3 Months")}>
            Continue to Dashboard
          </button>
        </div>

        <div className="subscription-card">
          <h3>1 Year Plan</h3>
          <p>Full Access</p>
          <p>Price: 15,000 Rs</p>
          <button onClick={() => handleContinue("1 Year")}>
            Continue to Dashboard
          </button>
        </div>
      </div>
    </div>
  );
}

export default Subscription;

