const express = require("express");
const sqlite3 = require("sqlite3").verbose();
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const path = require("path");
const dotenv = require("dotenv");
const Razorpay = require("razorpay");
const cookieParser = require("cookie-parser");
const crypto = require("crypto");
const { getUniqueHotelPhotos } = require("./hotelImages");
const {
    createHotelBookingService,
    validateCapturedPayment,
    verifyRazorpaySignature,
    verifyRazorpayWebhookSignature,
} = require("./hotelBooking");
const { createBookingHistoryService } = require("./bookingHistory");
const { createSupplierConfiguration } = require("./suppliers/supplierFactory");
const { createSupplierService } = require("./suppliers/supplierService");
const { createSupplierRouter } = require("./suppliers/supplierRoutes");
// Load environment variables
dotenv.config();

const SECRET =
    process.env.JWT_SECRET || "travel_secret_key";

const isProduction =
    process.env.NODE_ENV === "production";

if (isProduction && (!process.env.JWT_SECRET || process.env.JWT_SECRET.trim().length < 32)) {
    throw new Error("A JWT_SECRET of at least 32 characters must be configured in production.");
}

// Email service
const {
    sendEmail,
    verifyEmailConnection,
} = require("./emailService");

// Check Gmail connection
verifyEmailConnection();

const auth = require("./middleware/auth");
const createTrustedOriginMiddleware = require("./middleware/trustedOrigin");

const app = express();

const PORT = process.env.PORT || 3000;

const allowedOrigins = [
    ...(!isProduction ? [
        "http://localhost:5173",
        "http://localhost:5174",
        "http://localhost:5175",
        "http://localhost:5176",
        "http://localhost:5177",
        "http://127.0.0.1:5173",
        "http://127.0.0.1:5174",
        "http://127.0.0.1:5175",
        "http://127.0.0.1:5176",
        "http://127.0.0.1:5177",
    ] : []),
    "https://travel-dashboard-sklj.vercel.app",
    "https://travel-dashboard-lnfg.vercel.app"
];

const trustedOrigin = createTrustedOriginMiddleware(allowedOrigins);





app.use(
    cors({
        origin: (origin, callback) => {
            if (!origin) {
                return callback(null, true);
            }

            if (allowedOrigins.includes(origin)) {
                return callback(null, true);
            }

            console.log("❌ Blocked CORS origin:", origin);

            return callback(
                new Error(`Origin ${origin} not allowed by CORS`)
            );
        },

        credentials: true,
    })
);

app.use("/razorpay/webhook", express.raw({ type: "application/json" }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());



const dbPath = process.env.SQLITE_DB_PATH || path.join(__dirname, "travel.db");

const db = new sqlite3.Database(
    dbPath,
    (err) => {
        if (err) {
            console.error(
                "❌ SQLite connection failed:",
                err.message
            );
        } else {
            db.configure("busyTimeout", 5000);
            console.log(
                "✅ SQLite connected:",
                dbPath
            );
        }
    }
);


let razorpay = null;

if (
    process.env.RAZORPAY_KEY_ID &&
    process.env.RAZORPAY_KEY_SECRET
) {
    try {
        razorpay = new Razorpay({
            key_id: process.env.RAZORPAY_KEY_ID,
            key_secret: process.env.RAZORPAY_KEY_SECRET,
        });

        console.log("✅ Razorpay initialized");

    } catch (error) {
        console.error(
            "❌ Razorpay initialization failed:",
            error.message
        );
    }
} else {
    console.log(
        "⚠️ Razorpay keys not configured"
    );
}



function run(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(
            sql,
            params,
            function (err) {
                if (err) {
                    reject(err);
                } else {
                    resolve({
                        lastID: this.lastID,
                        changes: this.changes,
                    });
                }
            }
        );
    });
}

function all(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(
            sql,
            params,
            (err, rows) => {
                if (err) {
                    reject(err);
                } else {
                    resolve(rows);
                }
            }
        );
    });
}

function get(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(
            sql,
            params,
            (err, row) => {
                if (err) {
                    reject(err);
                } else {
                    resolve(row);
                }
            }
        );
    });
}

const hotelBooking = createHotelBookingService({ run, get, all });
const bookingHistory = createBookingHistoryService({ run, get, all });
const supplierConfiguration = createSupplierConfiguration();
const hotelSupplier = createSupplierService({ run, get, all, configuration: supplierConfiguration });
app.use("/hotel-suppliers", createSupplierRouter({
    express,
    auth,
    trustedOrigin,
    service: hotelSupplier,
}));

async function requireHotelAdmin(req, res, next) {
    const adminEmails = (process.env.HOTEL_ADMIN_EMAILS || "")
        .split(",")
        .map(email => email.trim().toLowerCase())
        .filter(Boolean);
    if (adminEmails.length === 0) {
        return res.status(503).json({
            success: false,
            message: "Hotel inventory administration is not configured.",
        });
    }

    try {
        const user = await get("SELECT email FROM users WHERE id = ?", [req.user.id]);
        if (!user || !adminEmails.includes(String(user.email || "").toLowerCase())) {
            return res.status(403).json({
                success: false,
                message: "Hotel inventory administrator access is required.",
            });
        }
        next();
    } catch (error) {
        console.error("HOTEL ADMIN AUTHORIZATION ERROR:", error);
        res.status(500).json({
            success: false,
            message: "Unable to verify inventory administration access.",
        });
    }
}

function normalizePhone(phone) {
    if (phone === null || phone === undefined) return "";

    const cleaned = String(phone)
        .trim()
        .replace(/\s+/g, "")
        .replace(/[()\-]/g, "");

    if (!cleaned) return "";

    let normalized = cleaned.replace(/[^\d+]/g, "");

    if (/^\d{10}$/.test(normalized)) {
        normalized = `+91${normalized}`;
    } else if (normalized.startsWith("00")) {
        normalized = `+${normalized.slice(2)}`;
    }

    if (!normalized.startsWith("+")) {
        normalized = `+${normalized}`;
    }

    if (!/^\+\d{8,15}$/.test(normalized)) {
        return "";
    }

    return normalized;
}

function isValidDateOnly(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
    }

    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) &&
        date.toISOString().slice(0, 10) === value;
}

function generateOtp() {
    return String(Math.floor(100000 + Math.random() * 900000));
}

async function sendOtpSms(phone, otp) {
    const normalizedPhone = normalizePhone(phone);

    if (!normalizedPhone) {
        throw new Error("Invalid phone number");
    }

    const accountSid = process.env.TWILIO_ACCOUNT_SID?.trim();
    const authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
    const fromNumber = process.env.TWILIO_PHONE_NUMBER?.trim();
    const allowDevOtp = process.env.ALLOW_DEV_OTP === "true";

    if (!accountSid || !authToken || !fromNumber) {
        if (allowDevOtp) {
            console.log(`DEV OTP for ${normalizedPhone}: ${otp}`);
            return {
                success: true,
                devMode: true,
                otp,
            };
        }

        throw new Error(
            "Twilio SMS is not configured. Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_PHONE_NUMBER in the server .env file."
        );
    }

    const auth = Buffer.from(`${accountSid}:${authToken}`).toString("base64");
    const body = new URLSearchParams({
        To: normalizedPhone,
        From: fromNumber,
        Body: `Your TravelHub OTP is ${otp}. Valid for 5 minutes.`,
    });

    const response = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
        {
            method: "POST",
            headers: {
                Authorization: `Basic ${auth}`,
                "Content-Type": "application/x-www-form-urlencoded",
            },
            body: body.toString(),
        }
    );

    if (!response.ok) {
        const text = await response.text();

        if (
            text.includes("verified recipient") ||
            text.includes("trial") ||
            text.includes("template")
        ) {
            throw new Error(
                "Twilio trial account: verify this recipient in Twilio Console under Verified Caller IDs, or upgrade the account before sending SMS."
            );
        }

        throw new Error(`OTP send failed: ${text}`);
    }

    return {
        success: true,
        devMode: false,
    };
}


async function initializeDatabase() {

    console.log("=================================");
    console.log("🔧 Initializing SQLite database");
    console.log("=================================");

await run("PRAGMA foreign_keys = ON");

// USERS FIRST
await run(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT,
    email TEXT UNIQUE,
    password TEXT,
    city TEXT DEFAULT 'Hyderabad',
    state TEXT DEFAULT 'Telangana',
    country TEXT DEFAULT 'India',
    photo TEXT DEFAULT 'https://i.pravatar.cc/150',
    updated_at TEXT,
    instagram TEXT DEFAULT '',
    facebook TEXT DEFAULT '',
    twitter TEXT DEFAULT '',
    linkedin TEXT DEFAULT '',
    youtube TEXT DEFAULT '',
    tiktok TEXT DEFAULT '',
    website TEXT DEFAULT '',
    is_private INTEGER DEFAULT 0
  )
`);

// BOOKINGS AFTER USERS
await run(`
  CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,

    user_id INTEGER NOT NULL,

    customer_name TEXT,
    customer_email TEXT,
    customer_contact TEXT,

    hotel_name TEXT NOT NULL,
    hotel_location TEXT,

    check_in TEXT NOT NULL,
    check_out TEXT NOT NULL,

    amount REAL NOT NULL,

    razorpay_order_id TEXT UNIQUE,
    razorpay_payment_id TEXT UNIQUE,

    status TEXT DEFAULT 'confirmed',

    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (user_id)
      REFERENCES users(id)
  )
`);

    const bookingColumns =
        await all("PRAGMA table_info(bookings)");

    const existingBookingColumns =
        new Set(bookingColumns.map(column => column.name));

    if (!existingBookingColumns.has("hotel_image")) {
        await run("ALTER TABLE bookings ADD COLUMN hotel_image TEXT");
        console.log("✅ Added bookings.hotel_image");
    }

    await hotelBooking.initialize();
    await bookingHistory.initialize();
    await hotelSupplier.initialize();

    const userColumns =
        await all("PRAGMA table_info(users)");

    const existingUserColumns =
        new Set(
            userColumns.map(
                column => column.name
            )
        );

    const userMigrations = [

        ["city", "TEXT DEFAULT 'Hyderabad'"],

        ["state", "TEXT DEFAULT 'Telangana'"],

        ["country", "TEXT DEFAULT 'India'"],

        [
            "photo",
            "TEXT DEFAULT 'https://i.pravatar.cc/150'"
        ],

        ["updated_at", "TEXT"],

        ["instagram", "TEXT DEFAULT ''"],
        ["facebook", "TEXT DEFAULT ''"],
        ["twitter", "TEXT DEFAULT ''"],
        ["linkedin", "TEXT DEFAULT ''"],
        ["youtube", "TEXT DEFAULT ''"],
        ["tiktok", "TEXT DEFAULT ''"],
        ["website", "TEXT DEFAULT ''"],

        ["is_private", "INTEGER DEFAULT 0"],
        ["face_descriptor", "TEXT"],
        ["face_browser_id", "TEXT"],
        ["phone", "TEXT"],
        ["otp_code", "TEXT"],
        ["otp_expires_at", "TEXT"],
        ["is_phone_verified", "INTEGER DEFAULT 0"],
    ];

    for (
        const [column, definition]
        of userMigrations
    ) {
        if (!existingUserColumns.has(column)) {
            try {
                await run(`
                    ALTER TABLE users
                    ADD COLUMN ${column} ${definition}
                `);

                console.log(
                    `✅ Added users.${column}`
                );

            } catch (error) {
                console.error(
                    `❌ Failed adding ${column}:`,
                    error.message
                );
            }
        }
    }

    await run(`
        UPDATE users
        SET updated_at = datetime('now')
        WHERE updated_at IS NULL
    `);

    

    await run(`
        CREATE TABLE IF NOT EXISTS trips (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT,
            location TEXT,
            price TEXT,
            image TEXT,
            start_date TEXT,
            end_date TEXT,
            user_id INTEGER
        )
    `);

    const tripColumns =
        await all("PRAGMA table_info(trips)");

    const existingTripColumns =
        new Set(tripColumns.map(column => column.name));

    for (const column of ["start_date", "end_date"]) {
        if (!existingTripColumns.has(column)) {
            await run(`ALTER TABLE trips ADD COLUMN ${column} TEXT`);
            console.log(`✅ Added trips.${column}`);
        }
    }

    db.run(`
  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT,
    is_read INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

    const notificationColumns =
        await all("PRAGMA table_info(notifications)");

    const existingNotificationColumns =
        new Set(
            notificationColumns.map(column => column.name)
        );

    if (!existingNotificationColumns.has("is_read")) {
        await run(`
        ALTER TABLE notifications
        ADD COLUMN is_read INTEGER DEFAULT 0
    `);

        console.log("✅ Added notifications.is_read");
    }
    

    await run(`
        CREATE TABLE IF NOT EXISTS destinations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT,
            country TEXT,
            image TEXT
        )
    `);

    

    await run(`
        CREATE TABLE IF NOT EXISTS followers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            follower_id INTEGER,
            following_id INTEGER,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,

            UNIQUE(
                follower_id,
                following_id
            )
        )
    `);

    

    await run(`
        CREATE TABLE IF NOT EXISTS follow_requests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,

            sender_id INTEGER NOT NULL,

            receiver_id INTEGER NOT NULL,

            status TEXT DEFAULT 'pending',

            created_at DATETIME
            DEFAULT CURRENT_TIMESTAMP,

            UNIQUE(
                sender_id,
                receiver_id
            )
        )
    `);

    

    await run(`
        CREATE TABLE IF NOT EXISTS close_friends (
            id INTEGER PRIMARY KEY AUTOINCREMENT,

            user_id INTEGER NOT NULL,

            friend_id INTEGER NOT NULL,

            created_at DATETIME
            DEFAULT CURRENT_TIMESTAMP,

            UNIQUE(
                user_id,
                friend_id
            )
        )
    `);

    await run(`
    CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,

        sender_id INTEGER NOT NULL,

        receiver_id INTEGER NOT NULL,

        message TEXT NOT NULL,

        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
`);

    

    await run(`
        CREATE TABLE IF NOT EXISTS blocked_users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,

            user_id INTEGER NOT NULL,

            blocked_user_id INTEGER NOT NULL,

            created_at DATETIME
            DEFAULT CURRENT_TIMESTAMP,

            UNIQUE(
                user_id,
                blocked_user_id
            )
        )
    `);

    

    await run(`
        CREATE TABLE IF NOT EXISTS content_preferences (
            id INTEGER PRIMARY KEY AUTOINCREMENT,

            user_id INTEGER UNIQUE NOT NULL,

            show_travel INTEGER DEFAULT 1,

            show_reels INTEGER DEFAULT 1,

            sensitive_content INTEGER DEFAULT 0,

            autoplay_reels INTEGER DEFAULT 1,

            updated_at DATETIME
            DEFAULT CURRENT_TIMESTAMP
        )
    `);

    

    await run(`
        CREATE TABLE IF NOT EXISTS likes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,

            user_id INTEGER,

            trip_id INTEGER,

            UNIQUE(
                user_id,
                trip_id
            )
        )
    `);

    

    await run(`
        CREATE TABLE IF NOT EXISTS comments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,

            user_id INTEGER,

            trip_id INTEGER,

            comment TEXT,

            created_at DATETIME
            DEFAULT CURRENT_TIMESTAMP
        )
    `);

    

    await run(`
        CREATE TABLE IF NOT EXISTS reels (
            id INTEGER PRIMARY KEY AUTOINCREMENT,

            user_id INTEGER NOT NULL,

            title TEXT,

            description TEXT,

            video_url TEXT,

            thumbnail TEXT,

            visibility TEXT DEFAULT 'public',

            created_at DATETIME
            DEFAULT CURRENT_TIMESTAMP
        )
    `);

    const reelColumns =
        await all("PRAGMA table_info(reels)");

    const existingReelColumns =
        new Set(
            reelColumns.map(
                column => column.name
            )
        );

    if (
        !existingReelColumns.has(
            "visibility"
        )
    ) {
        await run(`
            ALTER TABLE reels
            ADD COLUMN visibility
            TEXT DEFAULT 'public'
        `);
    }

    

    await run(`
        CREATE TABLE IF NOT EXISTS saved_reels (
            id INTEGER PRIMARY KEY AUTOINCREMENT,

            user_id INTEGER NOT NULL,

            reel_id INTEGER NOT NULL,

            created_at DATETIME
            DEFAULT CURRENT_TIMESTAMP,

            UNIQUE(
                user_id,
                reel_id
            )
        )
    `);

    

    await run(`
    CREATE TABLE IF NOT EXISTS reel_likes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,

        user_id INTEGER NOT NULL,

        reel_id INTEGER NOT NULL,

        created_at DATETIME
        DEFAULT CURRENT_TIMESTAMP,

        UNIQUE(
            user_id,
            reel_id
        )
    )
`);

    const reelLikeColumns =
        await all("PRAGMA table_info(reel_likes)");

    const existingReelLikeColumns =
        new Set(
            reelLikeColumns.map(
                column => column.name
            )
        );

    if (
        !existingReelLikeColumns.has(
            "created_at"
        )
    ) {
        await run(`
        ALTER TABLE reel_likes
        ADD COLUMN created_at DATETIME
        DEFAULT CURRENT_TIMESTAMP
    `);

        console.log(
            "✅ Added reel_likes.created_at"
        );
    }

    

    await run(`
        CREATE TABLE IF NOT EXISTS highlights (
            id INTEGER PRIMARY KEY AUTOINCREMENT,

            user_id INTEGER NOT NULL,

            title TEXT NOT NULL,

            cover_image TEXT,

            created_at DATETIME
            DEFAULT CURRENT_TIMESTAMP
        )
    `);

    

    await run(`
        CREATE TABLE IF NOT EXISTS highlight_reels (
            id INTEGER PRIMARY KEY AUTOINCREMENT,

            highlight_id INTEGER NOT NULL,

            reel_id INTEGER NOT NULL,

            UNIQUE(
                highlight_id,
                reel_id
            )
        )
    `);

    

    await run(`
        INSERT OR IGNORE INTO destinations
        (id, name, country, image)

        VALUES

        (
            1,
            'Bali',
            'Indonesia',
            'https://images.unsplash.com/photo-1537996194471-e657df975ab4'
        ),

        (
            2,
            'Paris',
            'France',
            'https://images.unsplash.com/photo-1502602898657-3e91760cbb34'
        ),

        (
            3,
            'Tokyo',
            'Japan',
            'https://images.unsplash.com/photo-1540959733332-eab4deabeeaf'
        ),

        (
            4,
            'Dubai',
            'UAE',
            'https://images.unsplash.com/photo-1512453979798-5ea266f8880c'
        ),

        (
            5,
            'Maldives',
            'Indian Ocean',
            'https://images.unsplash.com/photo-1507525428034-b723cf961d3e'
        )
    `);

    console.log("✅ Database initialization complete");
}



app.get("/", (req, res) => {
    res.json({
        success: true,
        message:
            "TravelHub Backend is running 🚀",
    });
});

app.get("/razorpay-key", (req, res) => {
  res.json({
    success: true,
    key: process.env.RAZORPAY_KEY_ID,
  });
});


app.get(
    "/destinations",
    async (req, res) => {
        try {
            const rows =
                await all(`
                    SELECT *
                    FROM destinations
                    ORDER BY id ASC
                `);

            res.json(rows);

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to load destinations",
            });
        }
    }
);

app.get(
    "/destinations/:id",
    async (req, res) => {
        try {
            const row =
                await get(
                    `
                    SELECT *
                    FROM destinations
                    WHERE id = ?
                    `,
                    [req.params.id]
                );

            if (!row) {
                return res.status(404).json({
                    message:
                        "Destination not found",
                });
            }

            res.json(row);

        } catch (error) {
            res.status(500).json({
                message:
                    "Database Error",
            });
        }
    }
);

app.get("/hotel-inventory", async (req, res) => {
    try {
        const hotels = await hotelBooking.listInventory();
        res.json({ success: true, hotels });
    } catch (error) {
        console.error("GET HOTEL INVENTORY ERROR:", error);
        res.status(500).json({ success: false, message: "Failed to load bookable hotels." });
    }
});

app.get("/hotel-inventory/rooms/:roomTypeId/availability", async (req, res) => {
    try {
        const roomTypeId = Number(req.params.roomTypeId);
        const availability = await hotelBooking.availability(
            roomTypeId,
            req.query.checkIn,
            req.query.checkOut
        );
        res.json({ success: true, availability });
    } catch (error) {
        res.status(error.status || 500).json({
            success: false,
            message: error.message || "Failed to check room availability.",
        });
    }
});

app.get("/admin/hotel-inventory", auth, requireHotelAdmin, async (req, res) => {
    try {
        const hotels = await hotelBooking.listInventory({ includeInactive: true });
        res.json({ success: true, hotels });
    } catch (error) {
        console.error("GET ADMIN HOTEL INVENTORY ERROR:", error);
        res.status(500).json({ success: false, message: "Failed to load inventory settings." });
    }
});

app.put(
    "/admin/hotel-inventory/room-types/:roomTypeId",
    auth,
    trustedOrigin,
    requireHotelAdmin,
    async (req, res) => {
        try {
            const price = Number(req.body.price);
            const totalRooms = Number(req.body.totalRooms);
            if (!Number.isFinite(price) || price < 0 || !Number.isInteger(totalRooms)) {
                return res.status(400).json({
                    success: false,
                    message: "Enter a valid nightly price and total room count.",
                });
            }
            const updated = await hotelBooking.updateRoomType({
                roomTypeId: Number(req.params.roomTypeId),
                pricePaise: Math.round(price * 100),
                totalRooms,
            });
            res.json({ success: true, roomType: updated });
        } catch (error) {
            res.status(error.status || 500).json({
                success: false,
                message: error.message || "Unable to update room inventory.",
            });
        }
    }
);

app.post("/hotel-reservations", auth, trustedOrigin, async (req, res) => {
    try {
        const reservation = await hotelBooking.createHold({
            userId: req.user.id,
            roomTypeId: Number(req.body.roomTypeId),
            checkIn: req.body.checkIn,
            checkOut: req.body.checkOut,
            rooms: Number(req.body.rooms),
        });
        res.status(201).json({ success: true, reservation });
    } catch (error) {
        res.status(error.status || 500).json({
            success: false,
            message: error.message || "Unable to hold rooms for those dates.",
            availableRooms: error.availableRooms,
        });
    }
});

app.post("/hotel-reservations/:reservationId/release", auth, trustedOrigin, async (req, res) => {
    try {
        await hotelBooking.releaseHold({
            userId: req.user.id,
            reservationId: req.params.reservationId,
        });
        res.json({ success: true });
    } catch (error) {
        console.error("RELEASE HOTEL HOLD ERROR:", error);
        res.status(500).json({ success: false, message: "Unable to release this room hold." });
    }
});

app.post("/hotel-reservations/:reservationId/payment-failed", auth, trustedOrigin, async (req, res) => {
    try {
        const reservationId = req.params.reservationId;
        const reservation = await hotelBooking.getReservation(reservationId, req.user.id);
        if (!reservation || !reservation.razorpay_order_id) {
            return res.status(404).json({ success: false, message: "Payment attempt is not linked to your room hold." });
        }
        const paymentId = typeof req.body.paymentId === "string" ? req.body.paymentId : null;
        let providerStatus = "reported_failed";
        if (paymentId) {
            if (!razorpay) {
                return res.status(503).json({ success: false, message: "Cannot verify the payment failure with Razorpay." });
            }
            const payment = await razorpay.payments.fetch(paymentId);
            if (payment.order_id !== reservation.razorpay_order_id) {
                return res.status(400).json({ success: false, message: "Payment does not match your room hold." });
            }
            providerStatus = payment.status;
        }
        const result = await hotelBooking.recordFailedPayment({
            userId: req.user.id,
            reservationId,
            paymentId,
            providerStatus,
        });
        res.json({ success: true, released: result.released, status: providerStatus });
    } catch (error) {
        res.status(error.status || 502).json({
            success: false,
            message: error.message || "Unable to verify the payment attempt.",
        });
    }
});

app.post("/hotel-reservations/:reservationId/order", auth, trustedOrigin, async (req, res) => {
    const reservationId = req.params.reservationId;
    let orderClaimed = false;
    try {
        if (!razorpay) {
            return res.status(503).json({ success: false, message: "Razorpay is not configured." });
        }
        const claim = await hotelBooking.claimOrder({
            userId: req.user.id,
            reservationId,
        });
        if (claim.existing) {
            const existingOrder = await razorpay.orders.fetch(claim.reservation.razorpay_order_id);
            return res.json({ success: true, order: existingOrder });
        }
        orderClaimed = true;
        const order = await razorpay.orders.create({
            amount: claim.reservation.amount_paise,
            currency: "INR",
            receipt: `h_${reservationId}`,
            notes: {
                reservation_id: reservationId,
                user_id: String(req.user.id),
            },
        });
        await hotelBooking.saveOrder({ reservationId, orderId: order.id });
        res.json({ success: true, order });
    } catch (error) {
        if (orderClaimed) {
            await hotelBooking.failOrder(reservationId).catch((updateError) => {
                console.error("RESET HOTEL ORDER STATE ERROR:", updateError);
            });
        }
        console.error("CREATE HOTEL PAYMENT ORDER ERROR:", error);
        res.status(error.status || 502).json({
            success: false,
            message: error.message || "Unable to create the Razorpay order.",
        });
    }
});

app.post("/hotel-reservations/:reservationId/verify-payment", auth, trustedOrigin, async (req, res) => {
    const { reservationId } = req.params;
    const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body;
    try {
        if (!razorpay || !process.env.RAZORPAY_KEY_SECRET) {
            return res.status(503).json({ success: false, message: "Razorpay payment verification is not configured." });
        }
        if (!orderId || !paymentId || !signature) {
            return res.status(400).json({ success: false, message: "Missing Razorpay payment details." });
        }
        const reservation = await hotelBooking.getReservation(reservationId, req.user.id);
        if (!reservation || reservation.razorpay_order_id !== orderId) {
            return res.status(400).json({ success: false, message: "Payment does not match your room reservation." });
        }
        if (!verifyRazorpaySignature({
            orderId,
            paymentId,
            signature,
            secret: process.env.RAZORPAY_KEY_SECRET,
        })) {
            return res.status(400).json({ success: false, message: "Payment signature verification failed." });
        }

        const [order, payment] = await Promise.all([
            razorpay.orders.fetch(orderId),
            razorpay.payments.fetch(paymentId),
        ]);
        if (!validateCapturedPayment(payment, order, reservation)) {
            if (payment.status !== "captured") {
                await hotelBooking.releaseHold({ userId: req.user.id, reservationId });
            }
            return res.status(402).json({
                success: false,
                message: "Razorpay has not confirmed a captured payment for this reservation.",
            });
        }

        const user = await get("SELECT name, email, phone FROM users WHERE id = ?", [req.user.id]);
        if (!user) {
            return res.status(401).json({ success: false, message: "Your account could not be verified." });
        }
        const result = await hotelBooking.confirmPayment({
            userId: req.user.id,
            reservationId,
            payment,
            user,
        });
        if (result.refundRequired) {
            let refund;
            let refundError;
            try {
                refund = await razorpay.payments.refund(payment.id, {
                    amount: payment.amount,
                    notes: { reservation_id: reservationId, reason: "Room hold expired before payment confirmation" },
                });
                if (refund.status === "failed") {
                    refundError = new Error("Razorpay reported a failed refund.");
                }
            } catch (error) {
                refundError = error;
                console.error("EXPIRED HOTEL RESERVATION REFUND ERROR:", error);
            }
            await hotelBooking.completeExpiredPaymentRefund({
                reservationId,
                refund,
                paymentRecordId: result.paymentRecordId,
                amountPaise: payment.amount,
                error: refundError,
            });
            return res.status(409).json({
                success: false,
                message: refundError
                    ? "Payment was captured after the room hold expired. The room was not booked, and the refund could not be initiated; contact support."
                    : "Payment was captured after the room hold expired. The room was not booked; a refund has been initiated.",
                refundStatus: refundError ? "failed" : (refund.status || "pending"),
            });
        }

        if (!result.alreadyConfirmed && user.email) {
            try {
                await sendEmail({
                    to: user.email,
                    subject: "Hotel booking confirmed - TravelHub",
                    html: `<p>Your payment was verified and your stay at ${result.booking.hotel_name} is confirmed.</p>
                      <p>Check-in: ${result.booking.check_in}<br>Check-out: ${result.booking.check_out}</p>`,
                });
            } catch (emailError) {
                console.error("HOTEL CONFIRMATION EMAIL ERROR:", emailError);
            }
        }
        res.json({ success: true, booking: result.booking });
    } catch (error) {
        console.error("VERIFY HOTEL PAYMENT ERROR:", error);
        res.status(error.status || 502).json({
            success: false,
            message: error.message || "Unable to verify payment with Razorpay.",
        });
    }
});

app.post("/bookings/:bookingId/cancel", auth, trustedOrigin, async (req, res) => {
    try {
        const existingBooking = await get(
            "SELECT booking_source FROM bookings WHERE id = ? AND user_id = ?",
            [Number(req.params.bookingId), req.user.id]
        );
        if (existingBooking?.booking_source?.startsWith("hotelbeds_")) {
            const cancellation = await hotelSupplier.cancel(req.user.id, Number(req.params.bookingId));
            return res.json({ success: true, ...cancellation });
        }
        const cancellation = await hotelBooking.cancelBooking({
            bookingId: Number(req.params.bookingId),
            userId: req.user.id,
            reason: typeof req.body.reason === "string" ? req.body.reason.slice(0, 500) : "",
        });
        if (!cancellation.refundEligible) {
            return res.json({
                success: true,
                status: "cancelled",
                refundStatus: "not_eligible",
                message: "Booking cancelled. The 24-hour full-refund cutoff has passed, so no refund is due.",
            });
        }
        if (!razorpay) {
            const error = new Error("Razorpay is not configured.");
            await hotelBooking.updateCancellationRefund({ bookingId: cancellation.booking.id, error });
            return res.status(503).json({
                success: false,
                message: "Cancellation was not completed because Razorpay refunds are unavailable. Your room remains booked.",
            });
        }
        let refund;
        let refundError;
        try {
            refund = await razorpay.payments.refund(cancellation.paymentId, {
                amount: cancellation.amountPaise,
                notes: { booking_id: String(cancellation.booking.id), reason: "Guest cancellation within policy" },
            });
            if (refund.status === "failed") {
                refundError = new Error("Razorpay reported a failed refund.");
            }
        } catch (error) {
            refundError = error;
            console.error("HOTEL CANCELLATION REFUND ERROR:", error);
        }
        await hotelBooking.updateCancellationRefund({
            bookingId: cancellation.booking.id,
            refund,
            error: refundError,
        });
        if (refundError) {
            return res.status(502).json({
                success: false,
                message: refund?.status === "failed"
                    ? "Razorpay declined the refund. Your booking remains active; you may submit a new cancellation request."
                    : "The refund request status could not be confirmed. Your room remains held while support reconciles the payment; do not retry checkout.",
            });
        }
        res.json({
            success: true,
            status: refund.status === "processed" ? "cancelled" : "cancellation_pending",
            refundStatus: refund.status || "pending",
            message: refund.status === "processed"
                ? "Booking cancelled and refund processed."
                : "Cancellation is pending. The room remains held until Razorpay confirms the refund.",
        });
    } catch (error) {
        res.status(error.status || 500).json({
            success: false,
            message: error.message || "Unable to cancel this booking.",
        });
    }
});

app.post("/razorpay/webhook", async (req, res) => {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    const signature = req.get("x-razorpay-signature");
    if (!secret) {
        return res.status(503).json({ success: false, message: "Razorpay webhook verification is not configured." });
    }
    if (!Buffer.isBuffer(req.body) || !verifyRazorpayWebhookSignature(req.body, signature, secret)) {
        return res.status(400).json({ success: false, message: "Invalid Razorpay webhook signature." });
    }

    let event;
    try {
        event = JSON.parse(req.body.toString("utf8"));
    } catch (error) {
        return res.status(400).json({ success: false, message: "Invalid Razorpay webhook JSON." });
    }
    if (event.event !== "refund.processed" && event.event !== "refund.failed") {
        return res.json({ received: true, ignored: true });
    }
    const refund = event.payload?.refund?.entity;
    const expectedStatus = event.event === "refund.processed" ? "processed" : "failed";
    if (!refund?.id || !refund.payment_id || refund.status !== expectedStatus || !Number.isInteger(refund.amount)) {
        return res.status(400).json({ success: false, message: "Razorpay refund webhook payload is incomplete." });
    }
    try {
        const result = await hotelBooking.applyRefundWebhook({
            refundId: refund.id,
            paymentId: refund.payment_id,
            amountPaise: refund.amount,
            status: refund.status,
        });
        res.json({ received: true, applied: result.applied, ignored: result.ignored });
    } catch (error) {
        console.error("RAZORPAY REFUND WEBHOOK ERROR:", error);
        res.status(error.status || 500).json({
            success: false,
            message: error.status ? error.message : "Unable to update the refund record.",
        });
    }
});


app.post("/create-order", auth, (_req, res) => res.status(410).json({ success: false, message: "This payment endpoint is retired. Use the hotel reservation checkout." }));

app.get("/mailbox/bookings", auth, async (req, res) => {
  try {
    const result = await bookingHistory.getPage(req.user.id, req.query);
    res.json({ success: true, ...result });

  } catch (error) {
    console.error("GET BOOKING MAILBOX ERROR:", error);

    res.status(error.status || 500).json({
      success: false,
      message: error.status === 400
        ? error.message
        : "Failed to load booking mailbox",
      ...(error.status === 400 ? { status: 400 } : {}),
    });
  }
});
// ============================================================
// VERIFY RAZORPAY PAYMENT + SEND BOOKING EMAILS
// ============================================================

app.post("/verify-payment", auth, (_req, res) => res.status(410).json({ success: false, message: "This payment endpoint is retired. Hotel bookings require an active room reservation and server-side payment verification." }));

app.post("/register", async (req, res) => {
    try {

        const {
            name,
            email,
            password,
            faceDescriptor,
            browserId,
        } = req.body;

        const hasFaceRegistration = faceDescriptor !== undefined && faceDescriptor !== null;

        if (!name || !email || (!password && !hasFaceRegistration)) {
            return res.status(400).json({
                success: false,
                message: hasFaceRegistration
                    ? "Name and email are required"
                    : "Name, email and password are required"
            });
        }

        if (hasFaceRegistration && !browserId) {
            return res.status(400).json({
                success: false,
                message: "Browser identity is required for face authentication"
            });
        }

        if (hasFaceRegistration && (!Array.isArray(faceDescriptor) || faceDescriptor.length !== 128)) {
            return res.status(400).json({
                success: false,
                message: "Face verification is required to register"
            });
        }

        if (hasFaceRegistration && faceDescriptor.some((value) => typeof value !== "number" || !Number.isFinite(value))) {
            return res.status(400).json({
                success: false,
                message: "Invalid face verification data"
            });
        }

        const existingEmail = await get(
            `SELECT id FROM users WHERE email = ? LIMIT 1`,
            [email]
        );

        if (existingEmail) {
            return res.status(400).json({
                success: false,
                message: "User already exists with this email"
            });
        }

        const registrationPassword = password || crypto.randomBytes(32).toString("hex");
        const hashedPassword = await bcrypt.hash(registrationPassword, 10);

        const result = await run(
            `
            INSERT INTO users
            (
                name,
                email,
                password,
                phone,
                face_descriptor,
                face_browser_id,
                updated_at
            )
            VALUES (?, ?, ?, NULL, ?, ?, datetime('now'))
            `,
            [
                name,
                email,
                hashedPassword,
                hasFaceRegistration ? JSON.stringify(faceDescriptor) : null,
                hasFaceRegistration ? browserId : null,
            ]
        );

        const token = jwt.sign({ id: result.lastID }, SECRET, { expiresIn: "7d" });
        setAuthCookies(res, token);

        return res.status(201).json({
            success: true,
            userId: result.lastID,
            message: "Registered successfully"
        });
    } catch (error) {
        console.error("REGISTER ERROR:", error);

        if (error.message && error.message.includes("UNIQUE")) {
            return res.status(400).json({
                success: false,
                message: "User already exists"
            });
        }

        return res.status(500).json({
            success: false,
            message: "Registration failed",
            error: error.message
        });
    }
});



app.post(
    "/login",
    async (req, res) => {
        try {

            const {
                email,
                password,
                phone,
                otp,
            } = req.body;

            if (phone && otp) {
                const normalizedPhone = normalizePhone(phone);
                const storedOtp = otpStore.get(normalizedPhone);

                if (!storedOtp || Date.now() > storedOtp.expiresAt) {
                    otpStore.delete(normalizedPhone);
                    return res.status(400).json({
                        success: false,
                        message: "OTP expired or invalid"
                    });
                }

                if (String(storedOtp.code) !== String(otp)) {
                    return res.status(400).json({
                        success: false,
                        message: "Invalid OTP"
                    });
                }

                const user = await get(
                    `SELECT * FROM users WHERE phone = ? LIMIT 1`,
                    [normalizedPhone]
                );

                if (!user) {
                    otpStore.delete(normalizedPhone);
                    return res.status(400).json({
                        success: false,
                        message: "This mobile number is not registered"
                    });
                }

                otpStore.delete(normalizedPhone);

                const token = jwt.sign({ id: user.id }, SECRET, { expiresIn: "7d" });
                setAuthCookies(res, token);

                return res.json({
                    success: true,
                    userId: user.id,
                    message: "Login successfully"
                });
            }

            if (!email || !password) {
                return res.status(400).json({
                    success: false,
                    message: "Email and password are required"
                });
            }

            const user = await get(
                `
                SELECT *
                FROM users
                WHERE email = ?
                `,
                [email]
            );

            if (!user) {
                return res.status(400).json({
                    message: "You are not registered yet. Please register first.",
                });
            }

            const valid = await bcrypt.compare(password, user.password);

            if (!valid) {
                return res.status(400).json({
                    message: "Invalid password",
                });
            }

            const token = jwt.sign({ id: user.id }, SECRET, { expiresIn: "7d" });
            setAuthCookies(res, token);

            res.json({
                success: true,
                userId: user.id,
                message: "Login successfully",
            });

        } catch (error) {
            console.error("LOGIN ERROR:", error);
            res.status(500).json({
                message: "Login failed",
                error: error.message,
            });
        }
    }
);



function setAuthCookies(
    res,
    token
) {

    const cookieOptions = {

        httpOnly: true,

        secure:
            isProduction,

        sameSite:
            isProduction
                ? "none"
                : "lax",

        maxAge:
            7 *
            24 *
            60 *
            60 *
            1000,

        path: "/",
    };

    res.cookie(
        "token",
        token,
        cookieOptions
    );

    if (!isProduction) {
        res.cookie(
            "dev_token",
            token,
            {
                httpOnly: false,
                secure: false,
                sameSite: "lax",
                maxAge:
                    7 *
                    24 *
                    60 *
                    60 *
                    1000,
                path: "/",
            }
        );
    }
}



app.get(
    "/profile",
    auth,
    async (req, res) => {
        try {

            const user =
                await get(
                    `
                    SELECT
                        id,
                        name,
                        email,
                        city,
                        state,
                        country,
                        photo,

                        instagram,
                        facebook,
                        twitter,
                        linkedin,
                        youtube,
                        tiktok,
                        website,

                        is_private

                    FROM users

                    WHERE id = ?
                    `,
                    [req.user.id]
                );

            if (!user) {
                return res.status(404).json({
                    message:
                        "User Not Found",
                });
            }

            res.json(user);

        } catch (error) {
            res.status(500).json({
                message:
                    "Database Error",
            });
        }
    }
);



app.get(
    "/users/:id",
    async (req, res) => {
        try {

            const user =
                await get(
                    `
                    SELECT
                        id,
                        name,
                        city,
                        state,
                        country,
                        photo,

                        instagram,
                        facebook,
                        twitter,
                        linkedin,
                        youtube,
                        tiktok,
                        website,

                        is_private

                    FROM users

                    WHERE id = ?
                    `,
                    [req.params.id]
                );

            if (!user) {
                return res.status(404).json({
                    message:
                        "User not found",
                });
            }

            res.json(user);

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to fetch user",
            });
        }
    }
);



app.get(
    "/users",
    async (req, res) => {
        try {

            const rows =
                await all(`
                    SELECT
                        id,
                        name,
                        city,
                        state,
                        country,
                        photo,
                        is_private

                    FROM users

                    ORDER BY
                        updated_at DESC,
                        id DESC
                `);

            res.json(rows);

        } catch (error) {
            res.status(500).json({
                message:
                    "Database error",
                error:
                    error.message,
            });
        }
    }
);



app.get(
    "/search-users",
    async (req, res) => {
        try {

            const search =
                req.query.search || "";

            const rows =
                await all(
                    `
                    SELECT
                        id,
                        name,
                        city,
                        state,
                        country,
                        photo,
                        is_private

                    FROM users

                    WHERE name LIKE ?

                    ORDER BY
                        updated_at DESC,
                        id DESC
                    `,
                    [`%${search}%`]
                );

            res.json(rows);

        } catch (error) {
            res.status(500).json({
                message:
                    "Database error",
            });
        }
    }
);



app.put(
    "/profile",
    auth,
    async (req, res) => {
        try {

            const {
                name,
                city,
                state,
                country,
                photo,

                instagram,
                facebook,
                twitter,
                linkedin,
                youtube,
                tiktok,
                website,

                is_private,

            } = req.body;

            await run(
                `
                UPDATE users

                SET

                    name = ?,
                    city = ?,
                    state = ?,
                    country = ?,
                    photo = ?,

                    instagram = ?,
                    facebook = ?,
                    twitter = ?,
                    linkedin = ?,
                    youtube = ?,
                    tiktok = ?,
                    website = ?,

                    is_private = ?,

                    updated_at =
                        CURRENT_TIMESTAMP

                WHERE id = ?
                `,
                [
                    name || "",
                    city || "",
                    state || "",
                    country || "",
                    photo || "",

                    instagram || "",
                    facebook || "",
                    twitter || "",
                    linkedin || "",
                    youtube || "",
                    tiktok || "",
                    website || "",

                    is_private ? 1 : 0,

                    req.user.id,
                ]
            );

            res.json({
                success: true,
                message:
                    "Profile Updated Successfully",
            });

        } catch (error) {
            res.status(500).json({
                message:
                    "Update Failed",
                error:
                    error.message,
            });
        }
    }
);



app.post(
    "/logout",
    (req, res) => {

        res.clearCookie(
            "token",
            {
                httpOnly: true,
                secure:
                    isProduction,
                sameSite:
                    isProduction
                        ? "none"
                        : "lax",
                path: "/",
            }
        );

        res.clearCookie(
            "dev_token",
            {
                path: "/",
            }
        );

        res.json({
            success: true,
            message:
                "Logout Done",
        });
    }
);



app.post(
    "/trips",
    auth,
    async (req, res) => {
        try {

            const {
                title,
                location,
                price,
                image,
                start_date,
                end_date,
            } = req.body;

            if (
                !title ||
                !location
            ) {
                return res.status(400).json({
                    message:
                        "Title and location are required",
                });
            }

            if (
                !isValidDateOnly(start_date) ||
                !isValidDateOnly(end_date) ||
                end_date < start_date
            ) {
                return res.status(400).json({
                    message: "Valid start and end dates are required, and the end date cannot be before the start date.",
                });
            }

            const hasPrice =
                price !== undefined &&
                price !== null &&
                price !== "";

            if (
                hasPrice &&
                (!Number.isFinite(Number(price)) || Number(price) < 0)
            ) {
                return res.status(400).json({
                    message: "Trip budget must be a non-negative number.",
                });
            }

            const result =
                await run(
                    `
                    INSERT INTO trips
                    (
                        title,
                        location,
                        price,
                        image,
                        start_date,
                        end_date,
                        user_id
                    )

                    VALUES
                    (?, ?, ?, ?, ?, ?, ?)
                    `,
                    [
                        title,
                        location,
                        hasPrice ? String(Number(price)) : "",
                        image || "",
                        start_date,
                        end_date,
                        req.user.id,
                    ]
                );

            res.json({
                success: true,
                id:
                    result.lastID,
                message:
                    "Trip added successfully",
            });

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to add trip",
                error:
                    error.message,
            });
        }
    }
);



app.get(
    "/trips",
    auth,
    async (req, res) => {
        try {

            const rows =
                await all(
                    `
                    SELECT *
                    FROM trips
                    WHERE user_id = ?
                    ORDER BY id DESC
                    `,
                    [req.user.id]
                );

            res.json(rows);

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to fetch trips",
            });
        }
    }
);

app.put(
    "/trips/:id/schedule",
    auth,
    async (req, res) => {
        try {
            const { start_date, end_date, price } = req.body;

            if (
                !isValidDateOnly(start_date) ||
                !isValidDateOnly(end_date) ||
                end_date < start_date
            ) {
                return res.status(400).json({
                    message: "Valid start and end dates are required, and the end date cannot be before the start date.",
                });
            }

            const hasPrice =
                price !== undefined &&
                price !== null &&
                price !== "";

            if (
                hasPrice &&
                (!Number.isFinite(Number(price)) || Number(price) < 0)
            ) {
                return res.status(400).json({
                    message: "Trip budget must be a non-negative number.",
                });
            }

            const result = await run(
                `
                UPDATE trips
                SET start_date = ?,
                    end_date = ?,
                    price = ?
                WHERE id = ? AND user_id = ?
                `,
                [
                    start_date,
                    end_date,
                    hasPrice ? String(Number(price)) : "",
                    req.params.id,
                    req.user.id,
                ]
            );

            if (!result.changes) {
                return res.status(404).json({ message: "Trip not found." });
            }

            res.json({ success: true, message: "Trip schedule updated." });
        } catch (error) {
            res.status(500).json({
                message: "Failed to update trip schedule",
                error: error.message,
            });
        }
    }
);


app.get(
    "/trips/:id",
    async (req, res) => {
        try {
            const trip = await get(
                `SELECT id, title, location, price, image, user_id FROM trips WHERE id = ? LIMIT 1`,
                [req.params.id]
            );

            if (!trip) {
                return res.status(404).json({
                    message: "Trip not found",
                });
            }

            res.json(trip);
        } catch (error) {
            res.status(500).json({
                message: "Failed to fetch trip",
            });
        }
    }
);



app.get(
    "/users/:id/trips",
    async (req, res) => {
        try {

            const rows =
                await all(
                    `
                    SELECT id, title, location, price, image, user_id
                    FROM trips

                    WHERE user_id = ?

                    ORDER BY id DESC
                    `,
                    [req.params.id]
                );

            res.json(rows);

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to load trips",
            });
        }
    }
);



app.post(
    "/follow/:id",
    auth,
    async (req, res) => {
        try {

            const followerId =
                req.user.id;

            const followingId =
                req.params.id;

            if (
                String(followerId) ===
                String(followingId)
            ) {
                return res.status(400).json({
                    message:
                        "You cannot follow yourself",
                });
            }

            const blocked = await get(
                `
    SELECT id
    FROM blocked_users

    WHERE
        (user_id = ? AND blocked_user_id = ?)

        OR

        (user_id = ? AND blocked_user_id = ?)
    `,
                [
                    followerId,
                    followingId,
                    followingId,
                    followerId,
                ]
            );

            if (blocked) {
                return res.status(403).json({
                    message:
                        "You cannot follow this user",
                });
            }

            const targetUser =
                await get(
                    `
                    SELECT
                        is_private

                    FROM users

                    WHERE id = ?
                    `,
                    [followingId]
                );

            if (!targetUser) {
                return res.status(404).json({
                    message:
                        "User not found",
                });
            }

            if (
                targetUser.is_private
            ) {

                await run(`
    INSERT INTO follow_requests
    (
        sender_id,
        receiver_id,
        status
    )
    VALUES (?, ?, 'pending')

    ON CONFLICT(sender_id, receiver_id)

    DO UPDATE SET
        status = 'pending',
        created_at = CURRENT_TIMESTAMP
`, [
                    followerId,
                    followingId,
                ]);

                return res.json({
                    success: true,
                    requested: true,
                    message:
                        "Follow request sent",
                });
            }

            await run(
                `
                INSERT INTO followers
                (
                    follower_id,
                    following_id
                )

                VALUES (?, ?)
                `,
                [
                    followerId,
                    followingId,
                ]
            );

            const follower = await get(
                `SELECT name FROM users WHERE id = ? LIMIT 1`,
                [followerId]
            );

            await run(
                `
                INSERT INTO notifications (user_id, type, title, message, is_read, created_at)
                VALUES (?, 'follow', 'New follower', ?, 0, datetime('now'))
                `,
                [followingId, `${follower?.name || "Someone"} started following you.`]
            );

            res.json({
                success: true,
                following: true,
                message:
                    "Followed successfully",
            });

        } catch (error) {
            res.status(400).json({
                message:
                    "Already following or request already sent",
            });
        }
    }
);



app.get(
    "/follow-requests",
    auth,
    async (req, res) => {
        try {

            const requests =
                await all(
                    `
                    SELECT

                        follow_requests.id,

                        follow_requests.sender_id,

                        follow_requests.created_at,

                        users.name,

                        users.photo

                    FROM follow_requests

                    JOIN users

                    ON users.id =
                       follow_requests.sender_id

                    WHERE
                        follow_requests.receiver_id = ?

                    AND
                        follow_requests.status = 'pending'

                    ORDER BY
                        follow_requests.created_at DESC
                    `,
                    [req.user.id]
                );

            res.json(requests);

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to load requests",
            });
        }
    }
);



app.post(
    "/follow-requests/:id/accept",
    auth,
    async (req, res) => {
        try {

            const request =
                await get(
                    `
                    SELECT *

                    FROM follow_requests

                    WHERE id = ?

                    AND receiver_id = ?
                    `,
                    [
                        req.params.id,
                        req.user.id,
                    ]
                );

            if (!request) {
                return res.status(404).json({
                    message:
                        "Request not found",
                });
            }

            await run(
                `
                INSERT OR IGNORE INTO followers
                (
                    follower_id,
                    following_id
                )

                VALUES (?, ?)
                `,
                [
                    request.sender_id,
                    req.user.id,
                ]
            );

            await run(
                `
                UPDATE follow_requests

                SET status = 'accepted'

                WHERE id = ?
                `,
                [req.params.id]
            );

            res.json({
                success: true,
                message:
                    "Follow request accepted",
            });

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to accept request",
            });
        }
    }
);



app.post(
    "/follow-requests/:id/reject",
    auth,
    async (req, res) => {
        try {

            await run(
                `
                UPDATE follow_requests

                SET status = 'rejected'

                WHERE id = ?

                AND receiver_id = ?
                `,
                [
                    req.params.id,
                    req.user.id,
                ]
            );

            res.json({
                success: true,
                message:
                    "Follow request rejected",
            });

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to reject request",
            });
        }
    }
);



app.delete(
    "/unfollow/:id",
    auth,
    async (req, res) => {
        try {

            await run(
                `
                DELETE FROM followers

                WHERE follower_id = ?

                AND following_id = ?
                `,
                [
                    req.user.id,
                    req.params.id,
                ]
            );

            res.json({
                success: true,
                message:
                    "Unfollowed successfully",
            });

        } catch (error) {
            res.status(500).json({
                message:
                    "Unable to unfollow",
            });
        }
    }
);



app.get(
    "/follow-status/:id",
    auth,
    async (req, res) => {
        try {

            const row =
                await get(
                    `
                    SELECT id

                    FROM followers

                    WHERE follower_id = ?

                    AND following_id = ?
                    `,
                    [
                        req.user.id,
                        req.params.id,
                    ]
                );

            const request =
                await get(
                    `
                    SELECT id

                    FROM follow_requests

                    WHERE sender_id = ?

                    AND receiver_id = ?

                    AND status = 'pending'
                    `,
                    [
                        req.user.id,
                        req.params.id,
                    ]
                );

            res.json({
                following:
                    !!row,

                requested:
                    !!request,
            });

        } catch (error) {
            res.status(500).json({
                message:
                    "Database error",
            });
        }
    }
);



app.get(
    "/followers-count/:id",
    async (req, res) => {
        try {

            const row =
                await get(
                    `
                    SELECT
                        COUNT(*) AS count

                    FROM followers

                    WHERE following_id = ?
                    `,
                    [req.params.id]
                );

            res.json(row);

        } catch (error) {
            res.status(500).json({
                message:
                    "Database error",
            });
        }
    }
);



app.get(
    "/following-count/:id",
    async (req, res) => {
        try {

            const row =
                await get(
                    `
                    SELECT
                        COUNT(*) AS count

                    FROM followers

                    WHERE follower_id = ?
                    `,
                    [req.params.id]
                );

            res.json(row);

        } catch (error) {
            res.status(500).json({
                message:
                    "Database error",
            });
        }
    }
);

app.get("/notifications", auth, async (req, res) => {
  try {

    const notifications = await all(`
      SELECT
        id,
        type,
        title,
        message,
        is_read,
        created_at
      FROM notifications
      WHERE user_id = ?
      ORDER BY created_at DESC
    `, [req.user.id]);

    res.json(notifications);

  } catch (error) {

    console.error(
      "GET NOTIFICATIONS ERROR:",
      error
    );

    res.status(500).json({
      success: false,
      message: "Failed to load notifications"
    });

  }
});




app.post(
    "/close-friends/:id",
    auth,
    async (req, res) => {
        try {

            if (String(req.user.id) === String(req.params.id)) {
                return res.status(400).json({
                    message: "You cannot add yourself to close friends",
                });
            }

            await run(
                `
                INSERT INTO close_friends
                (
                    user_id,
                    friend_id
                )

                VALUES (?, ?)
                `,
                [
                    req.user.id,
                    req.params.id,
                ]
            );

            res.json({
                success: true,
                message:
                    "Added to close friends",
            });

        } catch (error) {
            res.status(400).json({
                message:
                    "Already in close friends",
            });
        }
    }
);



app.post(
    "/messages/:id",
    auth,
    async (req, res) => {

        try {

            const receiverId = req.params.id;

            const { message } = req.body;

            if (!message || !message.trim()) {
                return res.status(400).json({
                    message: "Message cannot be empty"
                });
            }

            if (Number(receiverId) === Number(req.user.id)) {
                return res.status(400).json({
                    message: "You cannot message yourself"
                });
            }

            const result = await run(
                `
                INSERT INTO messages (
                    sender_id,
                    receiver_id,
                    message
                )
                VALUES (?, ?, ?)
                `,
                [
                    req.user.id,
                    receiverId,
                    message.trim()
                ]
            );

            res.status(201).json({
                message: "Message sent successfully",
                messageId: result.lastID
            });

        } catch (error) {

            console.error(
                "SEND MESSAGE ERROR:",
                error
            );

            res.status(500).json({
                message: "Failed to send message"
            });
        }

    }
);



app.get(
    "/messages/:id",
    auth,
    async (req, res) => {

        try {

            const otherUserId = req.params.id;

            const messages = await all(
                `
                SELECT
                    id,
                    sender_id,
                    receiver_id,
                    message,
                    created_at
                FROM messages
                WHERE
                    (
                        sender_id = ?
                        AND receiver_id = ?
                    )
                    OR
                    (
                        sender_id = ?
                        AND receiver_id = ?
                    )
                ORDER BY created_at ASC, id ASC
                `,
                [
                    req.user.id,
                    otherUserId,
                    otherUserId,
                    req.user.id
                ]
            );

            res.json(messages);

        } catch (error) {

            console.error(
                "GET CONVERSATION ERROR:",
                error
            );

            res.status(500).json({
                message: "Failed to load conversation"
            });
        }

    }
);

app.delete(
    "/close-friends/:id",
    auth,
    async (req, res) => {
        try {

            await run(
                `
                DELETE FROM close_friends

                WHERE user_id = ?

                AND friend_id = ?
                `,
                [
                    req.user.id,
                    req.params.id,
                ]
            );

            res.json({
                success: true,
                message:
                    "Removed from close friends",
            });

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to remove",
            });
        }
    }
);

app.get(
    "/close-friends",
    auth,
    async (req, res) => {
        try {

            const friends =
                await all(
                    `
                    SELECT
                        users.id,
                        users.name,
                        users.photo

                    FROM close_friends

                    JOIN users

                    ON users.id =
                       close_friends.friend_id

                    WHERE
                        close_friends.user_id = ?
                    `,
                    [req.user.id]
                );

            res.json(friends);

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to load close friends",
            });
        }
    }
);



app.post(
    "/block/:id",
    auth,
    async (req, res) => {
        try {

            if (
                String(req.user.id) ===
                String(req.params.id)
            ) {
                return res.status(400).json({
                    message:
                        "You cannot block yourself",
                });
            }

            await run(
                `
                INSERT INTO blocked_users
                (
                    user_id,
                    blocked_user_id
                )

                VALUES (?, ?)
                `,
                [
                    req.user.id,
                    req.params.id,
                ]
            );

            await run(
                `
                DELETE FROM followers

                WHERE

                (
                    follower_id = ?

                    AND following_id = ?
                )

                OR

                (
                    follower_id = ?

                    AND following_id = ?
                )
                `,
                [
                    req.user.id,
                    req.params.id,
                    req.params.id,
                    req.user.id,
                ]
            );

            res.json({
                success: true,
                message:
                    "User blocked",
            });

        } catch (error) {
            res.status(400).json({
                message:
                    "User already blocked",
            });
        }
    }
);

app.delete(
    "/block/:id",
    auth,
    async (req, res) => {
        try {

            await run(
                `
                DELETE FROM blocked_users

                WHERE user_id = ?

                AND blocked_user_id = ?
                `,
                [
                    req.user.id,
                    req.params.id,
                ]
            );

            res.json({
                success: true,
                message:
                    "User unblocked",
            });

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to unblock",
            });
        }
    }
);

app.get(
    "/blocked-users",
    auth,
    async (req, res) => {
        try {

            const users =
                await all(
                    `
                    SELECT
                        users.id,
                        users.name,
                        users.photo

                    FROM blocked_users

                    JOIN users

                    ON users.id =
                       blocked_users.blocked_user_id

                    WHERE
                        blocked_users.user_id = ?
                    `,
                    [req.user.id]
                );

            res.json(users);

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to load blocked users",
            });
        }
    }
);



app.get(
    "/content-preferences",
    auth,
    async (req, res) => {
        try {

            let preferences =
                await get(
                    `
                    SELECT *

                    FROM content_preferences

                    WHERE user_id = ?
                    `,
                    [req.user.id]
                );

            if (!preferences) {

                await run(
                    `
                    INSERT INTO content_preferences
                    (
                        user_id
                    )

                    VALUES (?)
                    `,
                    [req.user.id]
                );

                preferences =
                    await get(
                        `
                        SELECT *

                        FROM content_preferences

                        WHERE user_id = ?
                        `,
                        [req.user.id]
                    );
            }

            res.json(preferences);

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to load preferences",
            });
        }
    }
);

app.put(
    "/content-preferences",
    auth,
    async (req, res) => {
        try {

            const {
                show_travel = 1,
                show_reels = 1,
                sensitive_content = 0,
                autoplay_reels = 1,
            } = req.body;

            await run(
                `
                INSERT INTO content_preferences
                (
                    user_id,
                    show_travel,
                    show_reels,
                    sensitive_content,
                    autoplay_reels
                )

                VALUES (?, ?, ?, ?, ?)

                ON CONFLICT(user_id)

                DO UPDATE SET

                    show_travel =
                        excluded.show_travel,

                    show_reels =
                        excluded.show_reels,

                    sensitive_content =
                        excluded.sensitive_content,

                    autoplay_reels =
                        excluded.autoplay_reels,

                    updated_at =
                        CURRENT_TIMESTAMP
                `,
                [
                    req.user.id,
                    show_travel ? 1 : 0,
                    show_reels ? 1 : 0,
                    sensitive_content ? 1 : 0,
                    autoplay_reels ? 1 : 0,
                ]
            );

            res.json({
                success: true,
                message:
                    "Preferences updated",
            });

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to update preferences",
            });
        }
    }
);



app.post(
    "/reels",
    auth,
    async (req, res) => {
        try {

            const {
                title,
                description,
                video_url,
                thumbnail,
                visibility,
            } = req.body;

            if (!video_url) {
                return res.status(400).json({
                    message:
                        "Video URL is required",
                });
            }

            const allowedVisibility = [
                "public",
                "followers",
                "close_friends",
            ];

            const finalVisibility =
                allowedVisibility.includes(
                    visibility
                )
                    ? visibility
                    : "public";

            const result =
                await run(
                    `
                    INSERT INTO reels
                    (
                        user_id,
                        title,
                        description,
                        video_url,
                        thumbnail,
                        visibility
                    )

                    VALUES
                    (?, ?, ?, ?, ?, ?)
                    `,
                    [
                        req.user.id,
                        title || "",
                        description || "",
                        video_url,
                        thumbnail || "",
                        finalVisibility,
                    ]
                );

            res.json({
                success: true,
                id:
                    result.lastID,
                message:
                    "Reel created successfully",
            });

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to create reel",
                error:
                    error.message,
            });
        }
    }
);



app.get(
    "/reels",
    auth,
    async (req, res) => {
        try {

            const userId =
                req.user.id;

            const reels =
                await all(
                    `
                    SELECT

                        reels.*,

                        users.name,

                        users.photo,

                        COUNT(
                            DISTINCT reel_likes.id
                        ) AS likes_count,

                        CASE

                            WHEN EXISTS
                            (
                                SELECT 1

                                FROM reel_likes

                                WHERE
                                    reel_likes.reel_id =
                                    reels.id

                                AND
                                    reel_likes.user_id = ?
                            )

                            THEN 1

                            ELSE 0

                        END AS liked,

                        CASE

                            WHEN EXISTS
                            (
                                SELECT 1

                                FROM saved_reels

                                WHERE
                                    saved_reels.reel_id =
                                    reels.id

                                AND
                                    saved_reels.user_id = ?
                            )

                            THEN 1

                            ELSE 0

                        END AS saved

                    FROM reels

                    JOIN users

                    ON users.id =
                       reels.user_id

                    LEFT JOIN reel_likes

                    ON reel_likes.reel_id =
                       reels.id

                    WHERE

                        reels.visibility = 'public'

                    OR

                        reels.user_id = ?

                    OR

                        (
                            reels.visibility =
                            'followers'

                            AND EXISTS
                            (
                                SELECT 1

                                FROM followers

                                WHERE

                                    follower_id = ?

                                AND

                                    following_id =
                                    reels.user_id
                            )
                        )

                    OR

                        (
                            reels.visibility =
                            'close_friends'

                            AND EXISTS
                            (
                                SELECT 1

                                FROM close_friends

                                WHERE

                                    user_id =
                                    reels.user_id

                                AND

                                    friend_id = ?
                            )
                        )

                    GROUP BY reels.id

                    ORDER BY
                        reels.created_at DESC
                    `,
                    [
                        userId,
                        userId,
                        userId,
                        userId,
                        userId,
                    ]
                );

            res.json(reels);

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to load reels",
                error:
                    error.message,
            });
        }
    }
);



app.get(
    "/users/:id/reels",
    auth,
    async (req, res) => {
        try {

            const ownerId =
                req.params.id;

            const viewerId =
                req.user.id;

            const reels =
                await all(
                    `
                    SELECT *

                    FROM reels

                    WHERE user_id = ?

                    AND

                    (
                        visibility = 'public'

                        OR user_id = ?

                        OR
                        (
                            visibility = 'followers'

                            AND EXISTS
                            (
                                SELECT 1

                                FROM followers

                                WHERE

                                    follower_id = ?

                                AND

                                    following_id = ?
                            )
                        )

                        OR
                        (
                            visibility =
                            'close_friends'

                            AND EXISTS
                            (
                                SELECT 1

                                FROM close_friends

                                WHERE

                                    user_id = ?

                                AND

                                    friend_id = ?
                            )
                        )
                    )

                    ORDER BY
                        created_at DESC
                    `,
                    [
                        ownerId,
                        viewerId,
                        viewerId,
                        ownerId,
                        ownerId,
                        viewerId,
                    ]
                );

            res.json(reels);

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to load user reels",
            });
        }
    }
);



app.delete(
    "/reels/:id",
    auth,
    async (req, res) => {
        try {

            const reel = await get(
                `
                SELECT id
                FROM reels
                WHERE id = ?
                AND user_id = ?
                `,
                [
                    req.params.id,
                    req.user.id,
                ]
            );

            if (!reel) {
                return res.status(404).json({
                    message: "Reel not found",
                });
            }

            await run(`
                DELETE FROM reel_likes
                WHERE reel_id = ?
            `, [req.params.id]);

            await run(`
                DELETE FROM saved_reels
                WHERE reel_id = ?
            `, [req.params.id]);

            await run(`
                DELETE FROM highlight_reels
                WHERE reel_id = ?
            `, [req.params.id]);

            await run(`
                DELETE FROM reels
                WHERE id = ?
                AND user_id = ?
            `, [
                req.params.id,
                req.user.id,
            ]);

            res.json({
                success: true,
                message: "Reel deleted successfully",
            });

        } catch (error) {

            console.error(error);

            res.status(500).json({
                message: "Failed to delete reel",
            });
        }
    }
);



app.post(
    "/reels/:id/like",
    auth,
    async (req, res) => {
        try {

            await run(
                `
                INSERT INTO reel_likes
                (
                    user_id,
                    reel_id
                )

                VALUES (?, ?)
                `,
                [
                    req.user.id,
                    req.params.id,
                ]
            );

            res.json({
                success: true,
                message:
                    "Reel liked",
            });

        } catch (error) {
            res.status(400).json({
                message:
                    "Reel already liked",
            });
        }
    }
);



app.delete(
    "/reels/:id/like",
    auth,
    async (req, res) => {
        try {

            await run(
                `
                DELETE FROM reel_likes

                WHERE user_id = ?

                AND reel_id = ?
                `,
                [
                    req.user.id,
                    req.params.id,
                ]
            );

            res.json({
                success: true,
                message:
                    "Reel unliked",
            });

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to unlike reel",
            });
        }
    }
);



app.post(
    "/reels/:id/save",
    auth,
    async (req, res) => {
        try {

            await run(
                `
                INSERT INTO saved_reels
                (
                    user_id,
                    reel_id
                )

                VALUES (?, ?)
                `,
                [
                    req.user.id,
                    req.params.id,
                ]
            );

            res.json({
                success: true,
                message:
                    "Reel saved",
            });

        } catch (error) {
            res.status(400).json({
                message:
                    "Reel already saved",
            });
        }
    }
);



app.delete(
    "/reels/:id/save",
    auth,
    async (req, res) => {
        try {

            await run(
                `
                DELETE FROM saved_reels

                WHERE user_id = ?

                AND reel_id = ?
                `,
                [
                    req.user.id,
                    req.params.id,
                ]
            );

            res.json({
                success: true,
                message:
                    "Reel removed from saved",
            });

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to unsave reel",
            });
        }
    }
);



app.get(
    "/saved-reels",
    auth,
    async (req, res) => {
        try {

            const reels =
                await all(
                    `
                    SELECT

                        reels.*,

                        users.name,

                        users.photo,

                        saved_reels.created_at
                        AS saved_at

                    FROM saved_reels

                    JOIN reels

                    ON reels.id =
                       saved_reels.reel_id

                    JOIN users

                    ON users.id =
                       reels.user_id

                    WHERE
                        saved_reels.user_id = ?

                    ORDER BY
                        saved_reels.created_at DESC
                    `,
                    [req.user.id]
                );

            res.json(reels);

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to load saved reels",
            });
        }
    }
);



app.get(
    "/liked-reels",
    auth,
    async (req, res) => {
        try {

            const reels =
                await all(
                    `
                    SELECT

                        reels.*,

                        users.name,

                        users.photo,

                        reel_likes.created_at
                        AS liked_at

                    FROM reel_likes

                    JOIN reels

                    ON reels.id =
                       reel_likes.reel_id

                    JOIN users

                    ON users.id =
                       reels.user_id

                    WHERE
                        reel_likes.user_id = ?

                    ORDER BY
                        reel_likes.created_at DESC
                    `,
                    [req.user.id]
                );

            res.json(reels);

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to load liked reels",
            });
        }
    }
);



app.post(
    "/highlights",
    auth,
    async (req, res) => {
        try {

            const {
                title,
                cover_image,
            } = req.body;

            if (!title) {
                return res.status(400).json({
                    message:
                        "Highlight title is required",
                });
            }

            const result =
                await run(
                    `
                    INSERT INTO highlights
                    (
                        user_id,
                        title,
                        cover_image
                    )

                    VALUES (?, ?, ?)
                    `,
                    [
                        req.user.id,
                        title,
                        cover_image || "",
                    ]
                );

            res.json({
                success: true,
                id:
                    result.lastID,
                message:
                    "Highlight created",
            });

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to create highlight",
            });
        }
    }
);



app.get(
    "/users/:id/highlights",
    auth,
    async (req, res) => {
        try {

            const highlights =
                await all(
                    `
                    SELECT *

                    FROM highlights

                    WHERE user_id = ?

                    ORDER BY
                        created_at DESC
                    `,
                    [req.params.id]
                );

            res.json(highlights);

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to load highlights",
            });
        }
    }
);



app.put(
    "/highlights/:id",
    auth,
    async (req, res) => {
        try {

            const {
                title,
                cover_image,
            } = req.body;

            await run(
                `
                UPDATE highlights

                SET

                    title = ?,

                    cover_image = ?

                WHERE id = ?

                AND user_id = ?
                `,
                [
                    title,
                    cover_image || "",
                    req.params.id,
                    req.user.id,
                ]
            );

            res.json({
                success: true,
                message:
                    "Highlight updated",
            });

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to update highlight",
            });
        }
    }
);



app.delete(
    "/highlights/:id",
    auth,
    async (req, res) => {
        try {

            await run(
                `
                DELETE FROM highlights

                WHERE id = ?

                AND user_id = ?
                `,
                [
                    req.params.id,
                    req.user.id,
                ]
            );

            await run(
                `
                DELETE FROM highlight_reels

                WHERE highlight_id = ?
                `,
                [req.params.id]
            );

            res.json({
                success: true,
                message:
                    "Highlight deleted",
            });

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to delete highlight",
            });
        }
    }
);



app.post(
    "/highlights/:id/reels/:reelId",
    auth,
    async (req, res) => {
        try {

            const highlight =
                await get(
                    `
                    SELECT *

                    FROM highlights

                    WHERE id = ?

                    AND user_id = ?
                    `,
                    [
                        req.params.id,
                        req.user.id,
                    ]
                );

            if (!highlight) {
                return res.status(404).json({
                    message:
                        "Highlight not found",
                });
            }

            await run(
                `
                INSERT INTO highlight_reels
                (
                    highlight_id,
                    reel_id
                )

                VALUES (?, ?)
                `,
                [
                    req.params.id,
                    req.params.reelId,
                ]
            );

            res.json({
                success: true,
                message:
                    "Reel added to highlight",
            });

        } catch (error) {
            res.status(400).json({
                message:
                    "Reel already in highlight",
            });
        }
    }
);



app.delete(
    "/highlights/:id/reels/:reelId",
    auth,
    async (req, res) => {
        try {

            await run(
                `
                DELETE FROM highlight_reels

                WHERE highlight_id = ?

                AND reel_id = ?
                `,
                [
                    req.params.id,
                    req.params.reelId,
                ]
            );

            res.json({
                success: true,
                message:
                    "Reel removed from highlight",
            });

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to remove reel",
            });
        }
    }
);



app.get(
    "/highlights/:id/reels",
    auth,
    async (req, res) => {
        try {

            const reels =
                await all(
                    `
                    SELECT
                        reels.*

                    FROM highlight_reels

                    JOIN reels

                    ON reels.id =
                       highlight_reels.reel_id

                    WHERE
                        highlight_reels.highlight_id = ?

                    ORDER BY
                        reels.created_at DESC
                    `,
                    [req.params.id]
                );

            res.json(reels);

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to load highlight reels",
            });
        }
    }
);



app.post("/like/:id", auth, async (req, res) => {
    try {

        const userId = req.user.id;
        const tripId = req.params.id;
        const existingLike = await get(
            `
            SELECT id
            FROM likes
            WHERE user_id = ?
            AND trip_id = ?
            `,
            [userId, tripId]
        );

        if (existingLike) {

            await run(
                `
                DELETE FROM likes
                WHERE user_id = ?
                AND trip_id = ?
                `,
                [userId, tripId]
            );
            const count = await get(
                `
                SELECT COUNT(*) AS count
                FROM likes
                WHERE trip_id = ?
                `,
                [tripId]
            );

            return res.json({
                success: true,
                liked: false,
                count: count.count
            });
        }

        await run(
            `
            INSERT INTO likes
            (
                user_id,
                trip_id
            )
            VALUES (?, ?)
            `,
            [userId, tripId]
        );
        const trip = await get(
            `
            SELECT user_id, title
            FROM trips
            WHERE id = ?
            `,
            [tripId]
        );
        if (
            trip &&
            Number(trip.user_id) !== Number(userId)
        ) {

            await run(
                `
                INSERT INTO notifications
                (
                    user_id,
                    type,
                    title,
                    message
                )
                VALUES (?, ?, ?, ?)
                `,
                [
                    trip.user_id,
                    "like",
                    "❤️ Someone liked your trip!",
                    `Your "${trip.title}" trip received a new like.`
                ]
            );
        }
        const count = await get(
            `
            SELECT COUNT(*) AS count
            FROM likes
            WHERE trip_id = ?
            `,
            [tripId]
        );

        return res.json({
            success: true,
            liked: true,
            count: count.count
        });

    } catch (error) {

        console.error("LIKE TOGGLE ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to like/unlike trip"
        });
    }
});




app.get("/check-like/:id", auth, async (req, res) => {

    try {

        const row = await get(
            `
            SELECT id
            FROM likes
            WHERE user_id = ?
            AND trip_id = ?
            `,
            [
                req.user.id,
                req.params.id
            ]
        );

        res.json({
            liked: !!row
        });

    } catch (error) {

        console.error("CHECK LIKE ERROR:", error);

        res.status(500).json({
            message: "Database error"
        });
    }
});




app.get("/likes-count/:id", async (req, res) => {

    try {

        const row = await get(
            `
            SELECT COUNT(*) AS count
            FROM likes
            WHERE trip_id = ?
            `,
            [req.params.id]
        );

        res.json({
            count: Number(row.count || 0)
        });

    } catch (error) {

        console.error("LIKES COUNT ERROR:", error);

        res.status(500).json({
            message: "Database error"
        });
    }
});


app.post(
    "/comments/:tripId",
    auth,
    async (req, res) => {
        try {

            const comment =
                String(
                    req.body.comment || ""
                ).trim();

            if (!comment) {
                return res.status(400).json({
                    message:
                        "Comment cannot be empty",
                });
            }

            const result =
                await run(
                    `
                    INSERT INTO comments
                    (
                        user_id,
                        trip_id,
                        comment
                    )

                    VALUES (?, ?, ?)
                    `,
                    [
                        req.user.id,
                        req.params.tripId,
                        comment,
                    ]
                );

            res.json({
                success: true,

                id:
                    result.lastID,

                message:
                    "Comment added",
            });

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to add comment",
            });
        }
    }
);



app.get(
    "/comments/:tripId",
    async (req, res) => {
        try {

            const rows =
                await all(
                    `
                    SELECT

                        comments.id,

                        comments.comment,

                        comments.created_at,

                        users.id
                        AS user_id,

                        users.name,

                        users.photo

                    FROM comments

                    JOIN users

                    ON comments.user_id =
                       users.id

                    WHERE
                        comments.trip_id = ?

                    ORDER BY
                        comments.created_at DESC
                    `,
                    [req.params.tripId]
                );

            res.json(rows);

        } catch (error) {
            res.status(500).json({
                message:
                    "Failed to load comments",
            });
        }
    }
);







// =====================================================
// FACE LOGIN
// =====================================================

app.post("/face-login", async (req, res) => {
    try {

        console.log("=================================");
        console.log("FACE LOGIN REQUEST");
        console.log("=================================");

        console.log("Request body:", req.body);

        console.log(
            "Content-Type:",
            req.headers["content-type"]
        );

        if (
            !req.body ||
            typeof req.body !== "object"
        ) {
            return res.status(400).json({
                success: false,
                message:
                    "Request body is missing or invalid"
            });
        }

        const browserId =
            req.body.browserId;

        const email =
            req.body.email;

        const faceDescriptor =
            req.body.faceDescriptor;

        console.log(
            "Browser ID:",
            browserId
        );

        console.log(
            "Face descriptor exists:",
            !!faceDescriptor
        );

        console.log(
            "Face descriptor type:",
            typeof faceDescriptor
        );

        if (!browserId) {
            return res.status(400).json({
                success: false,
                message:
                    "Browser ID is required"
            });
        }

        if (
            !email ||
            typeof email !== "string"
        ) {
            return res.status(400).json({
                success: false,
                message:
                    "Registered email is required for face login"
            });
        }

        if (!faceDescriptor) {
            return res.status(400).json({
                success: false,
                message:
                    "Face descriptor is required"
            });
        }

        let currentFace;

        try {

            currentFace =
                Array.from(faceDescriptor);

        } catch (error) {

            console.error(
                "CURRENT FACE CONVERSION ERROR:",
                error
            );

            return res.status(400).json({
                success: false,
                message:
                    "Invalid current face data"
            });
        }

        if (!Array.isArray(currentFace)) {
            return res.status(400).json({
                success: false,
                message:
                    "Invalid face descriptor"
            });
        }

        console.log(
            "Current face length:",
            currentFace.length
        );

        if (currentFace.length !== 128) {
            return res.status(400).json({
                success: false,
                message:
                    "Face descriptor must contain 128 values"
            });
        }

        const user = await get(
            `
            SELECT
                id,
                name,
                email,
                face_browser_id,
                face_descriptor

            FROM users

            WHERE email = ?

            LIMIT 1
            `,
            [email.trim()]
        );

        console.log(
            "USER FOUND:",
            user
        );

        if (!user) {
            return res.status(401).json({
                success: false,
                message:
                    "This email is not registered. Please register first."
            });
        }

        const FACE_THRESHOLD = 0.40;

        if (!user.face_descriptor) {
            return res.status(401).json({
                success: false,
                message:
                    "Please enter your registered email and password to continue with face authentication."
            });
        }

        let savedFace;

        try {

            if (
                typeof user.face_descriptor ===
                "string"
            ) {

                savedFace =
                    JSON.parse(
                        user.face_descriptor
                    );

            } else {

                savedFace =
                    Array.from(
                        user.face_descriptor
                    );
            }

        } catch (error) {

            console.error(
                "SAVED FACE JSON ERROR:",
                error
            );

            return res.status(500).json({
                success: false,
                message:
                    "Saved face data is corrupted"
            });
        }

        if (!Array.isArray(savedFace)) {

            console.log(
                "Saved face:",
                savedFace
            );

            return res.status(500).json({
                success: false,
                message:
                    "Saved face data is invalid"
            });
        }

        console.log(
            "Saved face length:",
            savedFace.length
        );

        if (savedFace.length !== 128) {
            return res.status(500).json({
                success: false,
                message:
                    "Saved face descriptor must contain 128 values"
            });
        }

        let sum = 0;

        for (
            let i = 0;
            i < 128;
            i++
        ) {

            const savedValue =
                Number(savedFace[i]);

            const currentValue =
                Number(currentFace[i]);

            if (
                !Number.isFinite(savedValue) ||
                !Number.isFinite(currentValue)
            ) {

                return res.status(400).json({
                    success: false,
                    message:
                        "Invalid face descriptor values"
                });
            }

            const difference =
                savedValue -
                currentValue;

            sum +=
                difference *
                difference;
        }

        const distance =
            Math.sqrt(sum);

        console.log(
            "FACE DISTANCE:",
            distance
        );

        console.log(
            "FACE THRESHOLD:",
            FACE_THRESHOLD
        );

        if (
            distance >
            FACE_THRESHOLD
        ) {

            console.log(
                "❌ FACE DOES NOT MATCH"
            );

            return res.status(401).json({
                success: false,
                message:
                    "Face verification is not registered for this user. Please register first or use the registered face."
            });
        }

        const token =
            jwt.sign(
                {
                    id: user.id
                },
                SECRET,
                {
                    expiresIn: "7d"
                }
            );

        setAuthCookies(
            res,
            token
        );

        console.log(
            "✅ FACE LOGIN SUCCESS"
        );

        return res.status(200).json({
            success: true,
            userId: user.id,
            name: user.name,
            email: user.email,
            message:
                "Face login successful"
        });

    } catch (error) {

        console.error(
            "================================="
        );

        console.error(
            "❌ FACE LOGIN ERROR"
        );

        console.error(
            "ERROR MESSAGE:",
            error.message
        );

        console.error(
            "ERROR STACK:",
            error.stack
        );

        console.error(
            "================================="
        );

        return res.status(500).json({
            success: false,
            message:
                "Face login failed",
            error:
                error.message
        });
    }
});


// =====================================================
// NOTIFICATIONS - MARK ALL AS READ
// =====================================================

app.post(
    "/notifications/read-all",
    auth,
    async (req, res) => {

        try {

            await run(
                `
                UPDATE notifications

                SET is_read = 1

                WHERE user_id = ?
                `,
                [req.user.id]
            );

            res.json({
                success: true
            });

        } catch (error) {

            console.error(
                "READ ALL NOTIFICATIONS ERROR:",
                error
            );

            res.status(500).json({
                success: false,
                message:
                    "Failed to update notifications"
            });
        }
    }
);


// =====================================================
// DELETE NOTIFICATION
// =====================================================

app.delete(
    "/notifications/:id",
    auth,
    async (req, res) => {

        try {

            await run(
                `
                DELETE FROM notifications

                WHERE id = ?

                AND user_id = ?
                `,
                [
                    req.params.id,
                    req.user.id
                ]
            );

            res.json({
                success: true
            });

        } catch (error) {

            console.error(
                "DELETE NOTIFICATION ERROR:",
                error
            );

            res.status(500).json({
                success: false,
                message:
                    "Failed to remove notification"
            });
        }
    }
);

app.get(["/hotel-images", "/api/hotel-images"], async (req, res) => {
    try {
        const city = req.query.city || "hotel";
        const count = Number(req.query.count) || 15;

        const photos = await getUniqueHotelPhotos(city, count);

        res.json({
            success: true,
            photos: photos
        });

    } catch (error) {
        console.error("Hotel image route error:", error);

        res.status(500).json({
            success: false,
            message: "Unable to get hotel images"
        });
    }
});

// =====================================================
// EXPRESS ERROR HANDLER
// =====================================================

app.use(
    (err, req, res, next) => {

        console.error(
            "❌ Express error:",
            err
        );

        res.status(500).json({
            success: false,
            message:
                err.message ||
                "Internal Server Error"
        });
    }
);


// =====================================================
// START SERVER
// =====================================================

async function startServer() {

    try {

        await initializeDatabase();

        const holdExpiryTimer = setInterval(() => {
            hotelBooking.runExpirySweep().catch(error => {
                console.error("HOTEL HOLD EXPIRY SWEEP ERROR:", error);
            });
        }, 60_000);
        holdExpiryTimer.unref();

        app.listen(
            PORT,
            () => {

                console.log(
                    "================================="
                );

                console.log(
                    `🚀 TravelHub backend running on port ${PORT}`
                );

                console.log(
                    `🌍 Environment: ${
                        process.env.NODE_ENV ||
                        "development"
                    }`
                );

                console.log(
                    "================================="
                );
            }
        );

    } catch (error) {

        console.error(
            "❌ DATABASE INITIALIZATION FAILED"
        );

        console.error(
            error
        );

        process.exit(1);
    }
}

startServer();


// =====================================================
// PROCESS ERROR HANDLERS
// =====================================================

process.on(
    "uncaughtException",
    (error) => {

        console.error(
            "❌ Uncaught Exception:",
            error
        );
    }
);


process.on(
    "unhandledRejection",
    (reason) => {

        console.error(
            "❌ Unhandled Rejection:",
            reason
        );
    }
);