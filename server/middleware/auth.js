const jwt = require("jsonwebtoken");

const SECRET = process.env.JWT_SECRET || "travel_secret_key";

function auth(req, res, next) {
    const token = req.cookies?.token || req.cookies?.dev_token;

    if (!token) {
        return res.status(401).json({
            message: "Please Login First",
        });
    }

    try {
        req.user = jwt.verify(token, SECRET);
        next();
    } catch {
        return res.status(401).json({
            message: "Invalid token",
        });
    }
}

module.exports = auth;
