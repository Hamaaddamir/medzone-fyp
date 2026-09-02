import { Navigate, useLocation } from "react-router-dom";

// The rider signup form now lives as a tab on the main /signup page (see
// pages/auth/Signup.jsx). This route is kept — rather than removed — so a
// bookmarked or previously-shared /rider/signup link still lands somewhere
// useful instead of 404ing.
export default function RiderSignup() {
  const location = useLocation();
  return (
    <Navigate
      to="/signup"
      replace
      state={{ ...location.state, presetRole: "rider" }}
    />
  );
}
