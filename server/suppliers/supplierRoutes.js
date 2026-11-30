function createSupplierRouter({ express, auth, trustedOrigin, service }) {
  const router = express.Router();

  function sendError(res, error) {
    if (!error.status) console.error("HOTEL SUPPLIER ROUTE ERROR:", error);
    res.status(error.status || 500).json({
      success: false,
      message: error.message || "Hotel supplier request failed.",
      ...(error.offer ? { offer: error.offer, priceChanged: Boolean(error.priceChanged) } : {}),
      ...(error.bookingId ? { bookingId: error.bookingId } : {}),
    });
  }

  router.get("/status", auth, (_req, res) => {
    res.json({ success: true, ...service.getStatus() });
  });

  router.post("/search", auth, trustedOrigin, async (req, res) => {
    try {
      const offers = await service.search(req.user.id, req.body);
      res.json({ success: true, offers });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.get("/offers/:offerId", auth, async (req, res) => {
    try {
      res.json({ success: true, offer: await service.getOfferDetails(req.user.id, req.params.offerId) });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/offers/:offerId/recheck", auth, trustedOrigin, async (req, res) => {
    try {
      res.json({ success: true, ...(await service.recheckOffer(req.user.id, req.params.offerId)) });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/offers/:offerId/book", auth, trustedOrigin, async (req, res) => {
    try {
      res.json({ success: true, booking: await service.book(req.user.id, req.params.offerId, req.body) });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.get("/bookings/:bookingId", auth, async (req, res) => {
    try {
      const bookingId = Number(req.params.bookingId);
      if (!Number.isSafeInteger(bookingId) || bookingId < 1) {
        return res.status(400).json({ success: false, message: "Invalid booking ID." });
      }
      res.json({ success: true, booking: await service.getUserBooking(req.user.id, bookingId) });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/bookings/:bookingId/cancel", auth, trustedOrigin, async (req, res) => {
    try {
      const bookingId = Number(req.params.bookingId);
      if (!Number.isSafeInteger(bookingId) || bookingId < 1) {
        return res.status(400).json({ success: false, message: "Invalid booking ID." });
      }
      res.json({ success: true, ...(await service.cancel(req.user.id, bookingId)) });
    } catch (error) {
      sendError(res, error);
    }
  });

  return router;
}

module.exports = { createSupplierRouter };
