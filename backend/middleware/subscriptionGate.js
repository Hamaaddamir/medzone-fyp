// Subscription gate middleware
// Blocks pharmacist/CEO action features until they have an active subscription.

export const requireSubscription = async (req, res, next) => {
  try {
    // Only check for pharmacist and ceo roles
    if (req.user.role !== 'pharmacist' && req.user.role !== 'ceo') {
      return next();
    }

    const now = new Date();
    const isSubscribed = req.user.isSubscribed === true;
    const hasValidExpiry = req.user.subscriptionExpiry && new Date(req.user.subscriptionExpiry) > now;
    const hasActiveStatus = req.user.subscriptionStatus === 'active';

    if (isSubscribed && hasValidExpiry && hasActiveStatus) {
      return next();
    }

    return res.status(403).json({
      success: false,
      error: 'Subscription required',
      code: 'SUBSCRIPTION_REQUIRED',
      redirectTo: req.user.role === 'ceo' ? '/ceo/subscription' : '/pharmacist/subscription'
    });
  } catch (error) {
    return res.status(500).json({ success: false, error: 'Server error' });
  };
};