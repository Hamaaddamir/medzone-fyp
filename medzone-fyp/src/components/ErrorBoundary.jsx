import React from "react";

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, errorInfo) {
    console.error("ErrorBoundary caught an error:", error, errorInfo);
  }

  handleReload = () => {
    window.location.href = "/medzone";
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="error-boundary">
          <div className="error-boundary-icon">😕</div>
          <h1>Something went wrong</h1>
          <p>
            We're sorry, but something unexpected happened. Please try again or
            go back to the home page.
          </p>
          <button onClick={this.handleReload}>Go to Home</button>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;