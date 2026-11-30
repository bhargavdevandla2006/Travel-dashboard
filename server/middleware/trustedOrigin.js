function createTrustedOriginMiddleware(allowedOrigins) {
  const trustedOrigins = new Set(allowedOrigins);

  return function requireTrustedOrigin(req, res, next) {
    const origin = req.get("origin");
    if (!origin || trustedOrigins.has(origin)) {
      return next();
    }

    return res.status(403).json({
      success: false,
      message: "Request origin is not allowed.",
    });
  };
}

module.exports = createTrustedOriginMiddleware;
