function createHotelAdminMiddleware({ get, getAdminEmails }) {
    return async function requireHotelAdmin(req, res, next) {
        const adminEmails = String(getAdminEmails() || "")
            .split(",")
            .map((email) => email.trim().toLowerCase())
            .filter(Boolean);
        if (adminEmails.length === 0) {
            return res.status(503).json({
                success: false,
                message: "Hotel inventory administration is not configured.",
            });
        }

        try {
            const user = await get("SELECT email FROM users WHERE id = ?", [req.user.id]);
            const userEmail = String(user?.email || "").trim().toLowerCase();
            if (!userEmail || !adminEmails.includes(userEmail)) {
                return res.status(403).json({
                    success: false,
                    message: "Hotel inventory administrator access is required.",
                });
            }
            return next();
        } catch (error) {
            console.error("HOTEL ADMIN AUTHORIZATION ERROR:", error);
            return res.status(500).json({
                success: false,
                message: "Unable to verify inventory administration access.",
            });
        }
    };
}

module.exports = createHotelAdminMiddleware;
