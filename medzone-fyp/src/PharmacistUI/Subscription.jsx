import SubscriptionPage from "../components/SubscriptionPage";

/**
 * Pharmacist subscription page.
 * Shows role-based Basic plans and starts Stripe Checkout on subscribe.
 * Route: /pharmacist/subscription
 */
const Subscription = () => {
  return (
    <SubscriptionPage
      heading="Choose Your Plan"
      subtitle="Select a plan to start selling medicines"
      defaultFeatures={[
        "Single pharmacy",
        "Medicine management",
        "Order handling",
        "Customer chat",
      ]}
    />
  );
};

export default Subscription;

