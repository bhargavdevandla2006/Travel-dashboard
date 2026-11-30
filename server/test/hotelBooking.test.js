const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, before, test } = require("node:test");
const sqlite3 = require("sqlite3").verbose();
const {
  createHotelBookingService,
  validateCapturedPayment,
  verifyRazorpaySignature,
  verifyRazorpayWebhookSignature,
} = require("../hotelBooking");

let db;
let service;
let now;
let roomTypeId;
let preservedBooking;
let initialRoomTypes;
const run = (sql, params = []) => new Promise((resolve, reject) => {
  db.run(sql, params, function onRun(error) {
    if (error) reject(error);
    else resolve({ lastID: this.lastID, changes: this.changes });
  });
});
const get = (sql, params = []) => new Promise((resolve, reject) => {
  db.get(sql, params, (error, row) => error ? reject(error) : resolve(row));
});
const all = (sql, params = []) => new Promise((resolve, reject) => {
  db.all(sql, params, (error, rows) => error ? reject(error) : resolve(rows));
});

before(async () => {
  db = new sqlite3.Database(":memory:");
  await run("PRAGMA foreign_keys = ON");
  await run("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, email TEXT, phone TEXT)");
  await run(`
    CREATE TABLE bookings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      customer_name TEXT,
      customer_email TEXT,
      customer_contact TEXT,
      hotel_name TEXT NOT NULL,
      hotel_location TEXT,
      hotel_image TEXT,
      check_in TEXT NOT NULL,
      check_out TEXT NOT NULL,
      amount REAL NOT NULL,
      razorpay_order_id TEXT UNIQUE,
      razorpay_payment_id TEXT UNIQUE,
      status TEXT DEFAULT 'confirmed',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `);
  await run("INSERT INTO users (id, name, email, phone) VALUES (1, 'One', 'one@example.test', '111'), (2, 'Two', 'two@example.test', '222')");
  await run(
    `INSERT INTO bookings
     (user_id, hotel_name, check_in, check_out, amount, status)
     VALUES (1, 'Historical stay', '2029-01-01', '2029-01-02', 100, 'confirmed')`
  );
  preservedBooking = await get("SELECT id, hotel_name, amount FROM bookings LIMIT 1");
  now = new Date("2030-01-01T00:00:00.000Z");
  service = createHotelBookingService({ run, get, all, now: () => now });
  await service.initialize();
  initialRoomTypes = await all("SELECT price_paise, total_rooms, is_active FROM hotel_room_types");
  await run("UPDATE hotel_room_types SET total_rooms = 1, price_paise = 450000, is_active = 1");
  await run("UPDATE hotel_inventory SET is_active = 1");
  roomTypeId = (await get("SELECT id FROM hotel_room_types LIMIT 1")).id;
});

after(async () => {
  if (db) await new Promise((resolve, reject) => db.close((error) => error ? reject(error) : resolve()));
});

test("migration preserves old bookings and leaves new inventory inactive", async () => {
  const savedBooking = await get("SELECT id, hotel_name, amount FROM bookings WHERE id = ?", [preservedBooking.id]);
  assert.deepEqual(savedBooking, preservedBooking);
  assert.equal(initialRoomTypes.length, 2);
  assert.ok(initialRoomTypes.every((roomType) => (
    roomType.price_paise === 0 && roomType.total_rooms === 0 && roomType.is_active === 0
  )));
});

test("zero inventory cannot be listed or held", async () => {
  const configuredRoom = await get(
    "SELECT price_paise, total_rooms FROM hotel_room_types WHERE id = ?",
    [roomTypeId]
  );
  try {
    await service.updateRoomType({
      roomTypeId,
      pricePaise: 0,
      totalRooms: 0,
    });
    const listedRooms = await service.listInventory();
    assert.ok(!listedRooms.some((room) => room.room_type_id === roomTypeId));
    await assert.rejects(
      service.createHold({
        userId: 1,
        roomTypeId,
        checkIn: "2030-01-10",
        checkOut: "2030-01-11",
        rooms: 1,
      }),
      (error) => error.status === 404
    );
  } finally {
    await service.updateRoomType({
      roomTypeId,
      pricePaise: configuredRoom.price_paise,
      totalRooms: configuredRoom.total_rooms,
    });
  }
});

test("only one user receives the last room for overlapping dates", async () => {
  const outcomes = await Promise.allSettled([
    service.createHold({ userId: 1, roomTypeId, checkIn: "2030-02-10", checkOut: "2030-02-12", rooms: 1 }),
    service.createHold({ userId: 2, roomTypeId, checkIn: "2030-02-11", checkOut: "2030-02-13", rooms: 1 }),
  ]);
  assert.equal(outcomes.filter(({ status }) => status === "fulfilled").length, 1);
  assert.equal(outcomes.filter(({ status }) => status === "rejected").length, 1);
});

test("separate SQLite connections cannot reserve the same last room", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "hotel-booking-race-"));
  const databasePath = path.join(directory, "race.db");
  const connections = [];
  const createService = (connection) => {
    connection.configure("busyTimeout", 5000);
    const connectionRun = (sql, params = []) => new Promise((resolve, reject) => {
      connection.run(sql, params, function onRun(error) {
        if (error) reject(error);
        else resolve({ lastID: this.lastID, changes: this.changes });
      });
    });
    const connectionGet = (sql, params = []) => new Promise((resolve, reject) => {
      connection.get(sql, params, (error, row) => error ? reject(error) : resolve(row));
    });
    const connectionAll = (sql, params = []) => new Promise((resolve, reject) => {
      connection.all(sql, params, (error, rows) => error ? reject(error) : resolve(rows));
    });
    return {
      run: connectionRun,
      get: connectionGet,
      service: createHotelBookingService({
        run: connectionRun,
        get: connectionGet,
        all: connectionAll,
        now: () => new Date("2030-01-01T00:00:00.000Z"),
      }),
    };
  };
  const openConnection = () => new Promise((resolve, reject) => {
    const connection = new sqlite3.Database(databasePath, (error) => {
      if (error) reject(error);
      else {
        connections.push(connection);
        resolve(connection);
      }
    });
  });
  const closeConnection = (connection) => new Promise((resolve, reject) => {
    connection.close((error) => error ? reject(error) : resolve());
  });

  try {
    const first = createService(await openConnection());
    await first.run("PRAGMA foreign_keys = ON");
    await first.run("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, email TEXT, phone TEXT)");
    await first.run("CREATE TABLE bookings (id INTEGER PRIMARY KEY, user_id INTEGER)");
    await first.run("INSERT INTO users (id) VALUES (1), (2)");
    await first.service.initialize();
    await first.run("UPDATE hotel_room_types SET total_rooms = 1, price_paise = 10000, is_active = 1");
    await first.run("UPDATE hotel_inventory SET is_active = 1");
    const roomId = (await first.get("SELECT id FROM hotel_room_types LIMIT 1")).id;

    const second = createService(await openConnection());
    await second.run("PRAGMA foreign_keys = ON");
    await second.service.initialize();
    const outcomes = await Promise.allSettled([
      first.service.createHold({ userId: 1, roomTypeId: roomId, checkIn: "2030-02-10", checkOut: "2030-02-12", rooms: 1 }),
      second.service.createHold({ userId: 2, roomTypeId: roomId, checkIn: "2030-02-11", checkOut: "2030-02-13", rooms: 1 }),
    ]);
    assert.equal(outcomes.filter(({ status }) => status === "fulfilled").length, 1);
    assert.equal(outcomes.filter(({ status }) => status === "rejected").length, 1);
  } finally {
    await Promise.all(connections.map(closeConnection));
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("non-overlapping date ranges can both reserve the same room", async () => {
  const first = await service.createHold({ userId: 1, roomTypeId, checkIn: "2030-03-01", checkOut: "2030-03-03", rooms: 1 });
  const second = await service.createHold({ userId: 2, roomTypeId, checkIn: "2030-03-03", checkOut: "2030-03-05", rooms: 1 });
  assert.ok(first.id);
  assert.ok(second.id);
});

test("availability reflects occupied nights and keeps checkout dates exclusive", async () => {
  const hold = await service.createHold({
    userId: 1,
    roomTypeId,
    checkIn: "2030-03-10",
    checkOut: "2030-03-12",
    rooms: 1,
  });
  const overlapping = await service.availability(roomTypeId, "2030-03-11", "2030-03-13");
  const startsAtCheckout = await service.availability(roomTypeId, "2030-03-12", "2030-03-14");
  const beforeCheckIn = await service.availability(roomTypeId, "2030-03-08", "2030-03-10");
  assert.equal(overlapping.available_rooms, 0);
  assert.equal(startsAtCheckout.available_rooms, 1);
  assert.equal(beforeCheckIn.available_rooms, 1);
  assert.ok(hold.id);
});

test("expired holds release capacity for another user", async () => {
  const hold = await service.createHold({ userId: 1, roomTypeId, checkIn: "2030-04-01", checkOut: "2030-04-02", rooms: 1 });
  now = new Date(now.getTime() + 16 * 60 * 1000);
  const replacement = await service.createHold({ userId: 2, roomTypeId, checkIn: "2030-04-01", checkOut: "2030-04-02", rooms: 1 });
  const expired = await get("SELECT status FROM hotel_reservations WHERE id = ?", [hold.id]);
  assert.equal(expired.status, "expired");
  assert.ok(replacement.id);
});

test("a server-confirmed failed Razorpay attempt releases its hold", async () => {
  const hold = await service.createHold({ userId: 1, roomTypeId, checkIn: "2030-04-10", checkOut: "2030-04-11", rooms: 1 });
  await service.claimOrder({ userId: 1, reservationId: hold.id });
  await service.saveOrder({ reservationId: hold.id, orderId: "order_failed_test" });
  const result = await service.recordFailedPayment({
    userId: 1,
    reservationId: hold.id,
    paymentId: "pay_failed_test",
    providerStatus: "failed",
  });
  assert.equal(result.released, true);
  const reservation = await get("SELECT status FROM hotel_reservations WHERE id = ?", [hold.id]);
  assert.equal(reservation.status, "released");
});

test("an unverified or unidentified payment failure does not release its hold", async () => {
  const hold = await service.createHold({ userId: 1, roomTypeId, checkIn: "2030-04-15", checkOut: "2030-04-16", rooms: 1 });
  await service.claimOrder({ userId: 1, reservationId: hold.id });
  await service.saveOrder({ reservationId: hold.id, orderId: "order_unknown_test" });
  const result = await service.recordFailedPayment({
    userId: 1,
    reservationId: hold.id,
    providerStatus: "reported_failed",
  });
  assert.equal(result.released, false);
  const reservation = await get("SELECT status FROM hotel_reservations WHERE id = ?", [hold.id]);
  assert.equal(reservation.status, "held");
});

test("a reservation cannot be read or released by another user", async () => {
  const hold = await service.createHold({ userId: 1, roomTypeId, checkIn: "2030-04-20", checkOut: "2030-04-21", rooms: 1 });
  assert.ok(!(await service.getReservation(hold.id, 2)));
  assert.equal(await service.releaseHold({ userId: 2, reservationId: hold.id }), false);
  const stillHeld = await get("SELECT status FROM hotel_reservations WHERE id = ?", [hold.id]);
  assert.equal(stillHeld.status, "held");
});

test("only a server-fetched captured payment matching the saved order and amount is accepted", async () => {
  const hold = await service.createHold({ userId: 1, roomTypeId, checkIn: "2030-05-01", checkOut: "2030-05-02", rooms: 1 });
  const { reservation } = await service.claimOrder({ userId: 1, reservationId: hold.id });
  const order = {
    id: "order_real_test",
    amount: reservation.amount_paise,
    amount_paid: reservation.amount_paise,
    currency: "INR",
    status: "paid",
  };
  await service.saveOrder({ reservationId: hold.id, orderId: order.id });
  const saved = await service.getReservation(hold.id, 1);
  const captured = {
    id: "pay_real_test",
    order_id: order.id,
    amount: reservation.amount_paise,
    currency: "INR",
    status: "captured",
    captured: true,
  };
  assert.equal(validateCapturedPayment(captured, order, saved), true);
  assert.equal(validateCapturedPayment({ ...captured, status: "failed", captured: false }, order, saved), false);
  assert.equal(validateCapturedPayment({ ...captured, amount: captured.amount - 1 }, order, saved), false);

  const result = await service.confirmPayment({
    userId: 1,
    reservationId: hold.id,
    payment: captured,
    user: { name: "One", email: "one@example.test", phone: "111" },
  });
  assert.equal(result.booking.status, "confirmed");
  assert.equal(result.booking.payment_status, "captured");
});

test("validates the Razorpay checkout signature using a constant-time comparison", () => {
  const crypto = require("node:crypto");
  const secret = "test-only-secret";
  const signature = crypto.createHmac("sha256", secret)
    .update("order_test|payment_test")
    .digest("hex");
  assert.equal(verifyRazorpaySignature({
    orderId: "order_test",
    paymentId: "payment_test",
    signature,
    secret,
  }), true);
  assert.equal(verifyRazorpaySignature({
    orderId: "order_test",
    paymentId: "payment_test",
    signature: "invalid",
    secret,
  }), false);
});

test("validates webhook signatures against the original raw request body", () => {
  const crypto = require("node:crypto");
  const secret = "webhook-test-secret";
  const rawBody = Buffer.from('{"event":"refund.processed"}');
  const signature = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  assert.equal(verifyRazorpayWebhookSignature(rawBody, signature, secret), true);
  assert.equal(verifyRazorpayWebhookSignature(Buffer.from(`${rawBody} `), signature, secret), false);
  assert.equal(verifyRazorpayWebhookSignature(rawBody, "malformed", secret), false);
});

test("cancellation starts a refund only inside the 24-hour cutoff", async () => {
  const hold = await service.createHold({ userId: 1, roomTypeId, checkIn: "2030-06-05", checkOut: "2030-06-06", rooms: 1 });
  const { reservation } = await service.claimOrder({ userId: 1, reservationId: hold.id });
  await service.saveOrder({ reservationId: hold.id, orderId: "order_cancel_test" });
  const payment = {
    id: "pay_cancel_test",
    order_id: "order_cancel_test",
    amount: reservation.amount_paise,
    currency: "INR",
    status: "captured",
    captured: true,
  };
  const confirmed = await service.confirmPayment({
    userId: 1,
    reservationId: hold.id,
    payment,
    user: { name: "One", email: "one@example.test", phone: "111" },
  });
  const cancellation = await service.cancelBooking({ bookingId: confirmed.booking.id, userId: 1 });
  assert.equal(cancellation.refundEligible, true);
  await service.updateCancellationRefund({
    bookingId: confirmed.booking.id,
    refund: { id: "rfnd_cancel_test", status: "pending" },
  });
  const updatedBooking = await get("SELECT status, cancellation_status FROM bookings WHERE id = ?", [confirmed.booking.id]);
  assert.equal(updatedBooking.status, "cancellation_pending");
  assert.equal(updatedBooking.cancellation_status, "refund_pending");
  const processed = await service.applyRefundWebhook({
    refundId: "rfnd_cancel_test",
    paymentId: payment.id,
    amountPaise: payment.amount,
    status: "processed",
  });
  assert.equal(processed.applied, true);
  const cancelledBooking = await get("SELECT status, cancellation_status FROM bookings WHERE id = ?", [confirmed.booking.id]);
  assert.equal(cancelledBooking.status, "cancelled");
  assert.equal(cancelledBooking.cancellation_status, "refund_processed");
  const duplicate = await service.applyRefundWebhook({
    refundId: "rfnd_cancel_test",
    paymentId: payment.id,
    amountPaise: payment.amount,
    status: "failed",
  });
  assert.equal(duplicate.ignored, true);
  const stillCancelled = await get("SELECT status FROM bookings WHERE id = ?", [confirmed.booking.id]);
  assert.equal(stillCancelled.status, "cancelled");
});

test("a user cannot cancel another user's booking", async () => {
  const hold = await service.createHold({ userId: 1, roomTypeId, checkIn: "2030-06-10", checkOut: "2030-06-11", rooms: 1 });
  const { reservation } = await service.claimOrder({ userId: 1, reservationId: hold.id });
  await service.saveOrder({ reservationId: hold.id, orderId: "order_owner_test" });
  const confirmed = await service.confirmPayment({
    userId: 1,
    reservationId: hold.id,
    payment: {
      id: "pay_owner_test",
      order_id: "order_owner_test",
      amount: reservation.amount_paise,
      currency: "INR",
      status: "captured",
      captured: true,
    },
    user: { name: "One", email: "one@example.test", phone: "111" },
  });
  await assert.rejects(
    service.cancelBooking({ bookingId: confirmed.booking.id, userId: 2 }),
    (error) => error.status === 404
  );
  const booking = await get("SELECT status FROM bookings WHERE id = ?", [confirmed.booking.id]);
  assert.equal(booking.status, "confirmed");
});

test("a definitive refund failure restores a cancellation to confirmed", async () => {
  const hold = await service.createHold({ userId: 2, roomTypeId, checkIn: "2030-06-15", checkOut: "2030-06-16", rooms: 1 });
  const { reservation } = await service.claimOrder({ userId: 2, reservationId: hold.id });
  await service.saveOrder({ reservationId: hold.id, orderId: "order_refund_failed_test" });
  const payment = {
    id: "pay_refund_failed_test",
    order_id: "order_refund_failed_test",
    amount: reservation.amount_paise,
    currency: "INR",
    status: "captured",
    captured: true,
  };
  const confirmed = await service.confirmPayment({
    userId: 2,
    reservationId: hold.id,
    payment,
    user: { name: "Two", email: "two@example.test", phone: "222" },
  });
  const cancellation = await service.cancelBooking({ bookingId: confirmed.booking.id, userId: 2 });
  await service.updateCancellationRefund({
    bookingId: confirmed.booking.id,
    refund: { id: "rfnd_refund_failed_test", status: "pending" },
  });
  const failed = await service.applyRefundWebhook({
    refundId: "rfnd_refund_failed_test",
    paymentId: payment.id,
    amountPaise: payment.amount,
    status: "failed",
  });
  assert.equal(failed.applied, true);
  const booking = await get("SELECT status, cancellation_status, payment_status FROM bookings WHERE id = ?", [confirmed.booking.id]);
  assert.deepEqual(booking, {
    status: "confirmed",
    cancellation_status: "refund_failed",
    payment_status: "captured",
  });
  const reservationRow = await get("SELECT status FROM hotel_reservations WHERE id = ?", [cancellation.booking.reservation_id]);
  assert.equal(reservationRow.status, "confirmed");
});

test("expired captured payments have a durable refund intent before provider reconciliation", async () => {
  const hold = await service.createHold({ userId: 1, roomTypeId, checkIn: "2030-06-20", checkOut: "2030-06-21", rooms: 1 });
  const { reservation } = await service.claimOrder({ userId: 1, reservationId: hold.id });
  await service.saveOrder({ reservationId: hold.id, orderId: "order_expired_refund_test" });
  now = new Date(now.getTime() + 16 * 60 * 1000);
  await service.createHold({ userId: 2, roomTypeId, checkIn: "2030-06-20", checkOut: "2030-06-21", rooms: 1 });
  const payment = {
    id: "pay_expired_refund_test",
    order_id: "order_expired_refund_test",
    amount: reservation.amount_paise,
    currency: "INR",
    status: "captured",
    captured: true,
  };
  const result = await service.confirmPayment({
    userId: 1,
    reservationId: hold.id,
    payment,
    user: { name: "One", email: "one@example.test", phone: "111" },
  });
  assert.equal(result.refundRequired, true);
  const intent = await get("SELECT status FROM hotel_refunds WHERE payment_id = ?", [result.paymentRecordId]);
  assert.equal(intent.status, "requested");
  await service.completeExpiredPaymentRefund({
    reservationId: hold.id,
    refund: { id: "rfnd_expired_test", status: "pending" },
    paymentRecordId: result.paymentRecordId,
    amountPaise: payment.amount,
  });
  const applied = await service.applyRefundWebhook({
    refundId: "rfnd_expired_test",
    paymentId: payment.id,
    amountPaise: payment.amount,
    status: "processed",
  });
  assert.equal(applied.applied, true);
  const refund = await get("SELECT status FROM hotel_refunds WHERE payment_id = ?", [result.paymentRecordId]);
  assert.equal(refund.status, "processed");
});

test("cancellation after the 24-hour cutoff has no refund", async () => {
  now = new Date("2030-07-01T00:01:00.000Z");
  const hold = await service.createHold({ userId: 2, roomTypeId, checkIn: "2030-07-02", checkOut: "2030-07-03", rooms: 1 });
  const { reservation } = await service.claimOrder({ userId: 2, reservationId: hold.id });
  await service.saveOrder({ reservationId: hold.id, orderId: "order_late_cancel_test" });
  const result = await service.confirmPayment({
    userId: 2,
    reservationId: hold.id,
    payment: {
      id: "pay_late_cancel_test",
      order_id: "order_late_cancel_test",
      amount: reservation.amount_paise,
      currency: "INR",
      status: "captured",
      captured: true,
    },
    user: { name: "Two", email: "two@example.test", phone: "222" },
  });
  const cancellation = await service.cancelBooking({ bookingId: result.booking.id, userId: 2 });
  assert.equal(cancellation.refundEligible, false);
  const booking = await get("SELECT status, cancellation_status FROM bookings WHERE id = ?", [result.booking.id]);
  assert.equal(booking.status, "cancelled");
  assert.equal(booking.cancellation_status, "cancelled_no_refund");
});
