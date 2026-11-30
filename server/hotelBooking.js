const crypto = require("crypto");

const HOLD_MINUTES = 15;
const CANCELLATION_CUTOFF_HOURS = 24;
const MAX_STAY_NIGHTS = 365;

function createHotelBookingService({ run, get, all, now = () => new Date() }) {
  let transactionTail = Promise.resolve();

  async function withTransaction(work) {
    let release;
    const previous = transactionTail;
    transactionTail = new Promise((resolve) => {
      release = resolve;
    });
    await previous;

    try {
      await run("BEGIN IMMEDIATE");
      try {
        const result = await work();
        await run("COMMIT");
        return result;
      } catch (error) {
        await run("ROLLBACK");
        throw error;
      }

    } finally {
      release();
    }
  }

  function getNow() {
    return now().toISOString();
  }

  async function initialize() {
    await run(`
      CREATE TABLE IF NOT EXISTS hotel_inventory (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        inventory_key TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        location TEXT NOT NULL,
        image TEXT,
        is_active INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await run(`
      CREATE TABLE IF NOT EXISTS hotel_room_types (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        hotel_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        price_paise INTEGER NOT NULL DEFAULT 0 CHECK(price_paise >= 0),
        total_rooms INTEGER NOT NULL DEFAULT 0 CHECK(total_rooms >= 0),
        is_active INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (hotel_id) REFERENCES hotel_inventory(id),
        UNIQUE(hotel_id, name)
      )
    `);
    await run(`
      CREATE TABLE IF NOT EXISTS hotel_reservations (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        room_type_id INTEGER NOT NULL,
        check_in TEXT NOT NULL,
        check_out TEXT NOT NULL,
        rooms INTEGER NOT NULL CHECK(rooms > 0),
        amount_paise INTEGER NOT NULL CHECK(amount_paise > 0),
        status TEXT NOT NULL CHECK(status IN (
          'held', 'confirmed', 'expired', 'released', 'cancelled',
          'refund_pending', 'payment_received_refund_pending'
        )),
        expires_at TEXT,
        razorpay_order_id TEXT UNIQUE,
        order_status TEXT NOT NULL DEFAULT 'not_created',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id),
        FOREIGN KEY (room_type_id) REFERENCES hotel_room_types(id)
      )
    `);
    await run(`
      CREATE TABLE IF NOT EXISTS hotel_payments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        reservation_id TEXT NOT NULL UNIQUE,
        user_id INTEGER NOT NULL,
        razorpay_order_id TEXT NOT NULL UNIQUE,
        razorpay_payment_id TEXT NOT NULL UNIQUE,
        amount_paise INTEGER NOT NULL,
        currency TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (reservation_id) REFERENCES hotel_reservations(id),
        FOREIGN KEY (user_id) REFERENCES users(id)
      )
    `);
    await run(`
      CREATE TABLE IF NOT EXISTS hotel_payment_attempts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        reservation_id TEXT NOT NULL,
        user_id INTEGER NOT NULL,
        razorpay_order_id TEXT NOT NULL,
        razorpay_payment_id TEXT,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (reservation_id) REFERENCES hotel_reservations(id),
        FOREIGN KEY (user_id) REFERENCES users(id)
      )
    `);
    await run(`
      CREATE TABLE IF NOT EXISTS hotel_cancellations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        booking_id INTEGER NOT NULL UNIQUE,
        user_id INTEGER NOT NULL,
        reason TEXT,
        refund_eligible INTEGER NOT NULL,
        status TEXT NOT NULL,
        requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (booking_id) REFERENCES bookings(id),
        FOREIGN KEY (user_id) REFERENCES users(id)
      )
    `);
    await run(`
      CREATE TABLE IF NOT EXISTS hotel_refunds (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        booking_id INTEGER,
        payment_id INTEGER NOT NULL,
        razorpay_refund_id TEXT UNIQUE,
        amount_paise INTEGER NOT NULL,
        status TEXT NOT NULL,
        failure_reason TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (booking_id) REFERENCES bookings(id),
        FOREIGN KEY (payment_id) REFERENCES hotel_payments(id)
      )
    `);

    const bookingColumns = await all("PRAGMA table_info(bookings)");
    const existingBookingColumns = new Set(bookingColumns.map(({ name }) => name));
    const migrations = [
      ["reservation_id", "TEXT"],
      ["room_type_id", "INTEGER"],
      ["room_quantity", "INTEGER"],
      ["payment_status", "TEXT"],
      ["cancellation_status", "TEXT"],
    ];
    for (const [column, definition] of migrations) {
      if (!existingBookingColumns.has(column)) {
        await run(`ALTER TABLE bookings ADD COLUMN ${column} ${definition}`);
      }
    }
    await run(`
      CREATE UNIQUE INDEX IF NOT EXISTS bookings_reservation_id_unique
      ON bookings(reservation_id) WHERE reservation_id IS NOT NULL
    `);
    await run(`
      CREATE INDEX IF NOT EXISTS hotel_reservations_overlap_idx
      ON hotel_reservations(room_type_id, status, check_in, check_out)
    `);
    await run(`
      CREATE INDEX IF NOT EXISTS hotel_reservations_user_idx
      ON hotel_reservations(user_id, status)
    `);

    const hotels = [
      ["puri-candikuning", "Puri Candikuning Resort", "Bali, Indonesia", "https://images.unsplash.com/photo-1566073771259-6a8506099945"],
      ["banyan-resort", "Banyan Resort", "Bali, Indonesia", "https://images.unsplash.com/photo-1542314831-068cd1dbfeeb"],
    ];
    for (const [key, name, location, image] of hotels) {
      await run(
        `INSERT OR IGNORE INTO hotel_inventory (inventory_key, name, location, image, is_active)
         VALUES (?, ?, ?, ?, 0)`,
        [key, name, location, image]
      );
      const hotel = await get("SELECT id FROM hotel_inventory WHERE inventory_key = ?", [key]);
      await run(
        `INSERT OR IGNORE INTO hotel_room_types
         (hotel_id, name, price_paise, total_rooms, is_active)
         VALUES (?, 'Standard Room', 0, 0, 0)`,
        [hotel.id]
      );
    }
  }

  async function expireHolds() {
    await run(`
      UPDATE hotel_reservations
      SET status = 'expired'
      WHERE status = 'held'
        AND expires_at IS NOT NULL
        AND julianday(expires_at) <= julianday(?)
    `, [getNow()]);
  }

  async function runExpirySweep() {
    return withTransaction(expireHolds);
  }

  function validateDates(checkIn, checkOut) {
    const validDate = (value) => {
      if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const parsed = new Date(`${value}T00:00:00.000Z`);
      return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
    };
    if (!validDate(checkIn) || !validDate(checkOut) || checkIn >= checkOut) {
      throw Object.assign(new Error("Choose valid check-in and check-out dates."), { status: 400 });
    }

    const nights = Math.round(
      (new Date(`${checkOut}T00:00:00.000Z`) - new Date(`${checkIn}T00:00:00.000Z`)) / 86400000
    );
    const today = getNow().slice(0, 10);
    if (checkIn < today) {
      throw Object.assign(new Error("Check-in date cannot be in the past."), { status: 400 });
    }
    if (nights > MAX_STAY_NIGHTS) {
      throw Object.assign(new Error(`A stay cannot exceed ${MAX_STAY_NIGHTS} nights.`), { status: 400 });
    }
    return nights;
  }

  async function getAvailableRooms(roomTypeId, checkIn, checkOut, ignoreReservationId = null) {
    const roomType = await get(
      `SELECT rt.id, rt.name, rt.price_paise, rt.total_rooms, rt.is_active,
              h.id AS hotel_id, h.name AS hotel_name, h.location, h.image, h.is_active AS hotel_active
       FROM hotel_room_types rt
       JOIN hotel_inventory h ON h.id = rt.hotel_id
       WHERE rt.id = ?`,
      [roomTypeId]
    );
    if (!roomType || !roomType.is_active || !roomType.hotel_active) {
      throw Object.assign(new Error("This room type is not currently bookable."), { status: 404 });
    }

    await expireHolds();
    let remainingRooms = roomType.total_rooms;
    for (
      let night = new Date(`${checkIn}T00:00:00.000Z`);
      night < new Date(`${checkOut}T00:00:00.000Z`);
      night.setUTCDate(night.getUTCDate() + 1)
    ) {
      const date = night.toISOString().slice(0, 10);
      const occupied = await get(
        `SELECT COALESCE(SUM(rooms), 0) AS rooms
         FROM hotel_reservations
         WHERE room_type_id = ?
           AND status IN ('held', 'confirmed')
           AND check_in <= ? AND check_out > ?
           AND (? IS NULL OR id != ?)`,
        [roomTypeId, date, date, ignoreReservationId, ignoreReservationId]
      );
      remainingRooms = Math.min(remainingRooms, roomType.total_rooms - occupied.rooms);
    }
    return { ...roomType, available_rooms: Math.max(remainingRooms, 0) };
  }

  async function availability(roomTypeId, checkIn, checkOut) {
    const nights = validateDates(checkIn, checkOut);
    return withTransaction(async () => {
      const room = await getAvailableRooms(roomTypeId, checkIn, checkOut);
      return {
        hotel_id: room.hotel_id,
        hotel_name: room.hotel_name,
        location: room.location,
        room_type_id: room.id,
        room_type_name: room.name,
        price_paise: room.price_paise,
        nights,
        available_rooms: room.available_rooms,
      };
    });
  }

  async function createHold({ userId, roomTypeId, checkIn, checkOut, rooms }) {
    const nights = validateDates(checkIn, checkOut);
    if (!Number.isInteger(rooms) || rooms < 1) {
      throw Object.assign(new Error("Choose at least one room."), { status: 400 });
    }
    return withTransaction(async () => {
      const room = await getAvailableRooms(roomTypeId, checkIn, checkOut);
      if (room.available_rooms < rooms) {
        throw Object.assign(new Error("Not enough rooms are available for those dates."), {
          status: 409,
          availableRooms: room.available_rooms,
        });
      }
      const amountPaise = room.price_paise * nights * rooms;
      if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
        throw Object.assign(new Error("The room price is not configured for booking."), { status: 409 });
      }
      const id = crypto.randomUUID();
      const expiresAt = new Date(now().getTime() + HOLD_MINUTES * 60000).toISOString();
      await run(
        `INSERT INTO hotel_reservations
         (id, user_id, room_type_id, check_in, check_out, rooms, amount_paise, status, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'held', ?)`,
        [id, userId, roomTypeId, checkIn, checkOut, rooms, amountPaise, expiresAt]
      );
      return {
        id,
        hotelName: room.hotel_name,
        hotelLocation: room.location,
        hotelImage: room.image,
        roomTypeName: room.name,
        checkIn,
        checkOut,
        rooms,
        nights,
        amountPaise,
        expiresAt,
      };
    });
  }

  async function releaseHold({ userId, reservationId }) {
    return withTransaction(async () => {
      const result = await run(
        `UPDATE hotel_reservations SET status = 'released'
         WHERE id = ? AND user_id = ? AND status = 'held'`,
        [reservationId, userId]
      );
      return result.changes > 0;
    });
  }

  async function recordFailedPayment({ userId, reservationId, paymentId = null, providerStatus = "reported_failed" }) {
    return withTransaction(async () => {
      const reservation = await get(
        `SELECT * FROM hotel_reservations WHERE id = ? AND user_id = ?`,
        [reservationId, userId]
      );
      if (!reservation || !reservation.razorpay_order_id) {
        throw Object.assign(new Error("Payment attempt is not linked to your room hold."), { status: 404 });
      }
      if (providerStatus === "captured") {
        throw Object.assign(new Error("Razorpay reports a captured payment. Do not retry checkout; contact support to complete verification."), { status: 409 });
      }
      await run(
        `INSERT INTO hotel_payment_attempts
         (reservation_id, user_id, razorpay_order_id, razorpay_payment_id, status)
         VALUES (?, ?, ?, ?, ?)`,
        [reservationId, userId, reservation.razorpay_order_id, paymentId, providerStatus]
      );
      if (providerStatus === "failed") {
        await run(
          `UPDATE hotel_reservations SET status = 'released' WHERE id = ? AND status = 'held'`,
          [reservationId]
        );
        return { released: true };
      }
      return { released: false };
    });
  }

  async function claimOrder({ userId, reservationId }) {
    return withTransaction(async () => {
      await expireHolds();
      const reservation = await get(
        `SELECT * FROM hotel_reservations WHERE id = ? AND user_id = ?`,
        [reservationId, userId]
      );
      if (!reservation || reservation.status !== "held" || reservation.expires_at <= getNow()) {
        throw Object.assign(new Error("The room hold has expired. Select dates and try again."), { status: 409 });
      }
      if (reservation.razorpay_order_id) {
        return { reservation, existing: true };
      }
      if (reservation.order_status === "creating") {
        throw Object.assign(new Error("Payment order creation is already in progress."), { status: 409 });
      }
      await run(
        `UPDATE hotel_reservations SET order_status = 'creating' WHERE id = ?`,
        [reservationId]
      );
      return { reservation, existing: false };
    });
  }

  async function saveOrder({ reservationId, orderId }) {
    return withTransaction(async () => {
      const result = await run(
        `UPDATE hotel_reservations
         SET razorpay_order_id = ?, order_status = 'created'
         WHERE id = ? AND status = 'held' AND order_status = 'creating'
           AND julianday(expires_at) > julianday(?)`,
        [orderId, reservationId, getNow()]
      );
      if (result.changes === 0) {
        throw Object.assign(new Error("The room hold is no longer active."), { status: 409 });
      }
    });
  }

  async function failOrder(reservationId) {
    await run(
      `UPDATE hotel_reservations SET order_status = 'failed'
       WHERE id = ? AND order_status = 'creating'`,
      [reservationId]
    );
  }

  async function getReservation(reservationId, userId) {
    return get(
      `SELECT r.*, rt.name AS room_type_name, h.name AS hotel_name, h.location, h.image
       FROM hotel_reservations r
       JOIN hotel_room_types rt ON rt.id = r.room_type_id
       JOIN hotel_inventory h ON h.id = rt.hotel_id
       WHERE r.id = ? AND r.user_id = ?`,
      [reservationId, userId]
    );
  }

  async function confirmPayment({ userId, reservationId, payment, user }) {
    return withTransaction(async () => {
      const reservation = await getReservation(reservationId, userId);
      if (!reservation || reservation.razorpay_order_id !== payment.order_id) {
        throw Object.assign(new Error("Payment does not match your reservation."), { status: 400 });
      }
      const existing = await get("SELECT * FROM bookings WHERE reservation_id = ?", [reservationId]);
      if (existing) {
        if (existing.razorpay_payment_id !== payment.id) {
          throw Object.assign(new Error("A different payment is already recorded for this reservation."), { status: 409 });
        }
        return { booking: existing, alreadyConfirmed: true };
      }
      if (reservation.status !== "held" && reservation.status !== "expired") {
        throw Object.assign(new Error("This reservation cannot be confirmed."), { status: 409 });
      }

      let canReacquire = true;
      if (reservation.status === "expired" || reservation.expires_at <= getNow()) {
        try {
          const availabilityResult = await getAvailableRooms(
            reservation.room_type_id,
            reservation.check_in,
            reservation.check_out,
            reservation.id
          );
          canReacquire = availabilityResult.available_rooms >= reservation.rooms;
        } catch (error) {
          if (error.status !== 404) throw error;
          canReacquire = false;
        }
      }

      const paymentInsert = await run(
        `INSERT INTO hotel_payments
         (reservation_id, user_id, razorpay_order_id, razorpay_payment_id, amount_paise, currency, status)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          reservation.id,
          userId,
          payment.order_id,
          payment.id,
          payment.amount,
          payment.currency,
          canReacquire ? "captured" : "refund_pending",
        ]
      );

      if (!canReacquire) {
        await createRefundRecord({
          bookingId: null,
          paymentRecordId: paymentInsert.lastID,
          amountPaise: payment.amount,
          status: "requested",
        });
        await run(
          `UPDATE hotel_reservations SET status = 'payment_received_refund_pending' WHERE id = ?`,
          [reservation.id]
        );
        return {
          booking: null,
          paymentRecordId: paymentInsert.lastID,
          refundRequired: true,
        };
      }

      const bookingInsert = await run(
        `INSERT INTO bookings
         (user_id, customer_name, customer_email, customer_contact,
          hotel_name, hotel_location, hotel_image, check_in, check_out, amount,
          razorpay_order_id, razorpay_payment_id, status, reservation_id,
          room_type_id, room_quantity, payment_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, ?, ?, 'captured')`,
        [
          userId,
          user.name || "",
          user.email || "",
          user.phone || "",
          reservation.hotel_name,
          reservation.location,
          reservation.image,
          reservation.check_in,
          reservation.check_out,
          reservation.amount_paise / 100,
          payment.order_id,
          payment.id,
          reservation.id,
          reservation.room_type_id,
          reservation.rooms,
        ]
      );
      await run(
        `UPDATE hotel_reservations SET status = 'confirmed', expires_at = NULL WHERE id = ?`,
        [reservation.id]
      );
      const booking = await get("SELECT * FROM bookings WHERE id = ?", [bookingInsert.lastID]);
      return { booking, alreadyConfirmed: false };
    });
  }

  async function createRefundRecord({ bookingId, paymentRecordId, amountPaise, status, reason = null }) {
    return run(
      `INSERT INTO hotel_refunds
       (booking_id, payment_id, amount_paise, status, failure_reason)
       VALUES (?, ?, ?, ?, ?)`,
      [bookingId, paymentRecordId, amountPaise, status, reason]
    );
  }

  async function getPaymentByReservation(reservationId) {
    return get("SELECT * FROM hotel_payments WHERE reservation_id = ?", [reservationId]);
  }

  async function completeExpiredPaymentRefund({ reservationId, refund, paymentRecordId, amountPaise, error }) {
    return withTransaction(async () => {
      const currentRefund = await get(
        "SELECT status FROM hotel_refunds WHERE payment_id = ? AND booking_id IS NULL ORDER BY id DESC LIMIT 1",
        [paymentRecordId]
      );
      if (!currentRefund) {
        throw Object.assign(new Error("Expired payment refund intent was not found."), { status: 500 });
      }
      if (currentRefund.status === "processed" || currentRefund.status === "failed") return;

      const definitiveFailure = refund?.status === "failed";
      const status = definitiveFailure ? "failed" : (error ? "request_unknown" : (refund.status || "pending"));
      await run(
        `UPDATE hotel_refunds
         SET razorpay_refund_id = ?, status = ?, failure_reason = ?, updated_at = CURRENT_TIMESTAMP
         WHERE payment_id = ? AND amount_paise = ? AND status = 'requested' AND booking_id IS NULL`,
        [
          refund?.id || null,
          status,
          error?.message || (definitiveFailure ? "Razorpay reported a failed refund." : null),
          paymentRecordId,
          amountPaise,
        ]
      );
      await run(
        `UPDATE hotel_payments SET status = ? WHERE id = ?`,
        [definitiveFailure ? "refund_failed" : (error ? "refund_request_unknown" : "refund_pending"), paymentRecordId]
      );
      await run(
        `UPDATE hotel_reservations SET status = ? WHERE id = ?`,
        [definitiveFailure ? "payment_received_refund_pending" : "refund_pending", reservationId]
      );
    });
  }

  async function listInventory({ includeInactive = false } = {}) {
    const rows = await all(
      `SELECT h.id AS hotel_id, h.inventory_key, h.name AS hotel_name,
              h.location, h.image, h.is_active AS hotel_active,
              rt.id AS room_type_id, rt.name AS room_type_name,
              rt.price_paise, rt.total_rooms, rt.is_active AS room_active
       FROM hotel_inventory h
       JOIN hotel_room_types rt ON rt.hotel_id = h.id
       ${includeInactive ? "" : "WHERE h.is_active = 1 AND rt.is_active = 1 AND rt.price_paise > 0 AND rt.total_rooms > 0"}
       ORDER BY h.id, rt.id`
    );
    return rows;
  }

  async function updateRoomType({ roomTypeId, pricePaise, totalRooms, active }) {
    if (!Number.isSafeInteger(pricePaise) || pricePaise < 0 ||
        !Number.isInteger(totalRooms) || totalRooms < 0 || totalRooms > 10000) {
      throw Object.assign(new Error("Enter a valid non-negative nightly price and room count."), { status: 400 });
    }
    return withTransaction(async () => {
      const room = await get("SELECT id, hotel_id FROM hotel_room_types WHERE id = ?", [roomTypeId]);
      if (!room) {
        throw Object.assign(new Error("Room type not found."), { status: 404 });
      }
      await expireHolds();
      const reservations = await all(
        `SELECT check_in, check_out, rooms
         FROM hotel_reservations
         WHERE room_type_id = ? AND status IN ('held', 'confirmed')`,
        [roomTypeId]
      );
      const deltas = new Map();
      for (const reservation of reservations) {
        deltas.set(reservation.check_in, (deltas.get(reservation.check_in) || 0) + reservation.rooms);
        deltas.set(reservation.check_out, (deltas.get(reservation.check_out) || 0) - reservation.rooms);
      }
      let occupied = 0;
      let maxOccupied = 0;
      for (const [, delta] of [...deltas.entries()].sort(([a], [b]) => a.localeCompare(b))) {
        occupied += delta;
        maxOccupied = Math.max(maxOccupied, occupied);
      }
      if (totalRooms < maxOccupied) {
        throw Object.assign(new Error(`Room count cannot be lower than ${maxOccupied} rooms already held or booked on an overlapping night.`), { status: 409 });
      }
      const enabled = active !== false && pricePaise > 0 && totalRooms > 0 ? 1 : 0;
      await run(
        `UPDATE hotel_room_types SET price_paise = ?, total_rooms = ?, is_active = ? WHERE id = ?`,
        [pricePaise, totalRooms, enabled, roomTypeId]
      );
      await run("UPDATE hotel_inventory SET is_active = ? WHERE id = ?", [enabled, room.hotel_id]);
      return { roomTypeId, pricePaise, totalRooms, active: Boolean(enabled) };
    });
  }

  async function cancelBooking({ bookingId, userId, reason = "" }) {
    return withTransaction(async () => {
      const booking = await get(
        `SELECT b.*, p.id AS payment_record_id, p.status AS payment_state,
                p.razorpay_payment_id, p.amount_paise
         FROM bookings b
         LEFT JOIN hotel_payments p ON p.reservation_id = b.reservation_id
         WHERE b.id = ? AND b.user_id = ? AND b.reservation_id IS NOT NULL`,
        [bookingId, userId]
      );
      if (!booking) {
        throw Object.assign(new Error("Booking not found."), { status: 404 });
      }
      if (booking.status !== "confirmed") {
        throw Object.assign(new Error("Only confirmed bookings can be cancelled."), { status: 409 });
      }
      const today = getNow().slice(0, 10);
      if (booking.check_in <= today) {
        throw Object.assign(new Error("Bookings cannot be cancelled on or after check-in."), { status: 409 });
      }
      const deadline = new Date(`${booking.check_in}T00:00:00.000Z`).getTime() -
        CANCELLATION_CUTOFF_HOURS * 3600000;
      const refundEligible = now().getTime() <= deadline && booking.payment_state === "captured";
      const previousCancellation = await get(
        "SELECT id, status FROM hotel_cancellations WHERE booking_id = ?",
        [booking.id]
      );
      if (previousCancellation && previousCancellation.status !== "refund_failed") {
        throw Object.assign(new Error("A cancellation request is already being processed."), { status: 409 });
      }
      if (previousCancellation) {
        await run(
          `UPDATE hotel_cancellations
           SET reason = ?, refund_eligible = ?, status = ?, requested_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [reason, refundEligible ? 1 : 0, refundEligible ? "refund_pending" : "cancelled_no_refund", previousCancellation.id]
        );
      } else {
        await run(
          `INSERT INTO hotel_cancellations (booking_id, user_id, reason, refund_eligible, status)
           VALUES (?, ?, ?, ?, ?)`,
          [booking.id, userId, reason, refundEligible ? 1 : 0, refundEligible ? "refund_pending" : "cancelled_no_refund"]
        );
      }
      if (!refundEligible) {
        await run(
          `UPDATE bookings SET status = 'cancelled', cancellation_status = 'cancelled_no_refund'
           WHERE id = ?`,
          [booking.id]
        );
        await run(
          `UPDATE hotel_reservations SET status = 'cancelled' WHERE id = ?`,
          [booking.reservation_id]
        );
        return { booking, refundEligible: false, paymentId: null, paymentRecordId: null };
      }
      const refund = await createRefundRecord({
        bookingId: booking.id,
        paymentRecordId: booking.payment_record_id,
        amountPaise: booking.amount_paise,
        status: "requested",
      });
      await run(
        `UPDATE bookings SET status = 'cancellation_pending', cancellation_status = 'refund_pending'
         WHERE id = ?`,
        [booking.id]
      );
      return {
        booking,
        refundEligible: true,
        paymentId: booking.razorpay_payment_id,
        paymentRecordId: booking.payment_record_id,
        refundRecordId: refund.lastID,
        amountPaise: booking.amount_paise,
      };
    });
  }

  async function updateCancellationRefund({ bookingId, refund, error }) {
    return withTransaction(async () => {
      const currentRefund = await get(
        "SELECT status FROM hotel_refunds WHERE booking_id = ? ORDER BY id DESC LIMIT 1",
        [bookingId]
      );
      if (currentRefund?.status === "processed" || currentRefund?.status === "failed") return;

      const definitiveFailure = refund?.status === "failed";
      const requestUnknown = Boolean(error && !definitiveFailure);
      const status = definitiveFailure || requestUnknown
        ? (requestUnknown ? "request_unknown" : "failed")
        : (refund.status || "pending");
      await run(
        `UPDATE hotel_refunds
         SET razorpay_refund_id = ?, status = ?, failure_reason = ?, updated_at = CURRENT_TIMESTAMP
         WHERE booking_id = ? AND status = 'requested'`,
        [refund?.id || null, status, error?.message || (definitiveFailure ? "Razorpay reported a failed refund." : null), bookingId]
      );
      if (definitiveFailure) {
        await run("UPDATE hotel_cancellations SET status = 'refund_failed' WHERE booking_id = ?", [bookingId]);
        await run(
          `UPDATE bookings
           SET status = 'confirmed', cancellation_status = 'refund_failed', payment_status = 'captured'
           WHERE id = ? AND status = 'cancellation_pending'`,
          [bookingId]
        );
        const booking = await get("SELECT reservation_id FROM bookings WHERE id = ?", [bookingId]);
        await run("UPDATE hotel_reservations SET status = 'confirmed' WHERE id = ?", [booking.reservation_id]);
        await run(
          `UPDATE hotel_payments SET status = 'captured' WHERE id = (
             SELECT payment_id FROM hotel_refunds WHERE booking_id = ? ORDER BY id DESC LIMIT 1
           )`,
          [bookingId]
        );
      } else if (requestUnknown) {
        await run("UPDATE hotel_cancellations SET status = 'refund_request_unknown' WHERE booking_id = ?", [bookingId]);
        await run(
          `UPDATE bookings SET cancellation_status = 'refund_request_unknown'
           WHERE id = ? AND status = 'cancellation_pending'`,
          [bookingId]
        );
      } else if (status === "processed") {
        await run("UPDATE hotel_cancellations SET status = 'refund_processed' WHERE booking_id = ?", [bookingId]);
        await run(
          `UPDATE hotel_payments SET status = 'refunded' WHERE id = (
             SELECT payment_id FROM hotel_refunds WHERE booking_id = ? ORDER BY id DESC LIMIT 1
           )`,
          [bookingId]
        );
        await run(
          `UPDATE bookings SET status = 'cancelled', cancellation_status = 'refund_processed', payment_status = 'refunded'
           WHERE id = ? AND status = 'cancellation_pending'`,
          [bookingId]
        );
        const booking = await get("SELECT reservation_id FROM bookings WHERE id = ?", [bookingId]);
        await run("UPDATE hotel_reservations SET status = 'cancelled' WHERE id = ?", [booking.reservation_id]);
      } else {
        await run("UPDATE hotel_cancellations SET status = 'refund_pending' WHERE booking_id = ?", [bookingId]);
        await run(
          `UPDATE hotel_payments SET status = 'refund_pending' WHERE id = (
             SELECT payment_id FROM hotel_refunds WHERE booking_id = ? ORDER BY id DESC LIMIT 1
           )`,
          [bookingId]
        );
        await run(
          `UPDATE bookings SET cancellation_status = 'refund_pending'
           WHERE id = ? AND status = 'cancellation_pending'`,
          [bookingId]
        );
      }
    });
  }

  async function applyRefundWebhook({ refundId, paymentId, amountPaise, status }) {
    if (!["processed", "failed"].includes(status)) {
      return { applied: false, ignored: true };
    }
    return withTransaction(async () => {
      let refundRecord = await get(
        "SELECT * FROM hotel_refunds WHERE razorpay_refund_id = ?",
        [refundId]
      );
      if (!refundRecord) {
        refundRecord = await get(
          `SELECT r.* FROM hotel_refunds r
           JOIN hotel_payments p ON p.id = r.payment_id
           WHERE r.razorpay_refund_id IS NULL
             AND r.status IN ('requested', 'request_unknown', 'pending')
             AND p.razorpay_payment_id = ?
             AND r.amount_paise = ?
           ORDER BY r.id DESC
           LIMIT 1`,
          [paymentId, amountPaise]
        );
      }
      if (!refundRecord) {
        return { applied: false, ignored: true };
      }
      const payment = await get("SELECT * FROM hotel_payments WHERE id = ?", [refundRecord.payment_id]);
      if (!payment || payment.razorpay_payment_id !== paymentId ||
          payment.amount_paise < amountPaise || refundRecord.amount_paise !== amountPaise) {
        throw Object.assign(new Error("Razorpay refund webhook does not match the saved payment."), { status: 400 });
      }
      if (refundRecord.status === "processed" || refundRecord.status === "failed") {
        return { applied: false, ignored: true };
      }
      await run(
        `UPDATE hotel_refunds
         SET razorpay_refund_id = ?, status = ?, failure_reason = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [refundId, status, status === "failed" ? "Razorpay reported a failed refund." : null, refundRecord.id]
      );
      await run(
        "UPDATE hotel_payments SET status = ? WHERE id = ?",
        [
          status === "processed" ? "refunded" : (refundRecord.booking_id ? "captured" : "refund_failed"),
          payment.id,
        ]
      );
      if (refundRecord.booking_id) {
        if (status === "processed") {
          await run(
            `UPDATE hotel_cancellations SET status = 'refund_processed' WHERE booking_id = ?`,
            [refundRecord.booking_id]
          );
          await run(
            `UPDATE bookings SET status = 'cancelled', cancellation_status = 'refund_processed', payment_status = 'refunded'
             WHERE id = ? AND status = 'cancellation_pending'`,
            [refundRecord.booking_id]
          );
          const booking = await get(
            "SELECT reservation_id FROM bookings WHERE id = ?",
            [refundRecord.booking_id]
          );
          await run(
            "UPDATE hotel_reservations SET status = 'cancelled' WHERE id = ?",
            [booking.reservation_id]
          );
        } else {
          await run(
            `UPDATE hotel_cancellations SET status = 'refund_failed' WHERE booking_id = ?`,
            [refundRecord.booking_id]
          );
          await run(
            `UPDATE bookings
             SET status = 'confirmed', cancellation_status = 'refund_failed', payment_status = 'captured'
             WHERE id = ? AND status = 'cancellation_pending'`,
            [refundRecord.booking_id]
          );
          const booking = await get(
            "SELECT reservation_id FROM bookings WHERE id = ?",
            [refundRecord.booking_id]
          );
          await run(
            "UPDATE hotel_reservations SET status = 'confirmed' WHERE id = ?",
            [booking.reservation_id]
          );
        }
      } else if (status === "processed") {
        await run(
          "UPDATE hotel_reservations SET status = 'released' WHERE id = ?",
          [payment.reservation_id]
        );
      }
      return { applied: true, bookingId: refundRecord.booking_id };
    });
  }

  return {
    initialize,
    withTransaction,
    validateDates,
    availability,
    createHold,
    releaseHold,
    recordFailedPayment,
    claimOrder,
    saveOrder,
    failOrder,
    getReservation,
    confirmPayment,
    getPaymentByReservation,
    completeExpiredPaymentRefund,
    listInventory,
    updateRoomType,
    cancelBooking,
    updateCancellationRefund,
    applyRefundWebhook,
    expireHolds,
    runExpirySweep,
  };
}

function verifyRazorpaySignature({ orderId, paymentId, signature, secret }) {
  if (!orderId || !paymentId || !signature || !secret) return false;
  const expected = crypto.createHmac("sha256", secret)
    .update(`${orderId}|${paymentId}`)
    .digest();
  let supplied;
  try {
    supplied = Buffer.from(signature, "hex");
  } catch {
    return false;
  }
  return supplied.length === expected.length && crypto.timingSafeEqual(expected, supplied);
}

function verifyRazorpayWebhookSignature(rawBody, signature, secret) {
  if (!Buffer.isBuffer(rawBody) || !signature || !secret) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest();
  let supplied;
  try {
    supplied = Buffer.from(signature, "hex");
  } catch {
    return false;
  }
  return supplied.length === expected.length && crypto.timingSafeEqual(expected, supplied);
}

function validateCapturedPayment(payment, order, reservation) {
  return Boolean(
    payment &&
    order &&
    payment.id &&
    payment.order_id === order.id &&
    order.id === reservation.razorpay_order_id &&
    order.status === "paid" &&
    order.amount_paid === reservation.amount_paise &&
    payment.status === "captured" &&
    payment.captured === true &&
    payment.amount === reservation.amount_paise &&
    order.amount === reservation.amount_paise &&
    payment.currency === "INR" &&
    order.currency === "INR"
  );
}

module.exports = {
  CANCELLATION_CUTOFF_HOURS,
  HOLD_MINUTES,
  createHotelBookingService,
  validateCapturedPayment,
  verifyRazorpaySignature,
  verifyRazorpayWebhookSignature,
};