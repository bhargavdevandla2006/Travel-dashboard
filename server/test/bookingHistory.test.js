const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const sqlite3 = require("sqlite3").verbose();
const { createBookingHistoryService } = require("../bookingHistory");

let db;
let history;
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
  await run(`
    CREATE TABLE bookings (
      id INTEGER PRIMARY KEY,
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
      razorpay_order_id TEXT,
      razorpay_payment_id TEXT,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      reservation_id TEXT,
      room_type_id INTEGER,
      room_quantity INTEGER,
      payment_status TEXT,
      cancellation_status TEXT
    )
  `);
  await run("CREATE TABLE hotel_refunds (id INTEGER PRIMARY KEY, booking_id INTEGER, status TEXT)");
  const rows = [];
  for (let id = 1; id <= 5000; id += 1) {
    const userId = id % 2 === 0 ? 1 : 2;
    const hotel = id % 4 === 0 ? "Harbor Hotel" : "Alpine Lodge";
    const status = id % 3 === 0 ? "confirmed" : (id % 5 === 0 ? "cancellation_pending" : "cancelled");
    const day = String((id % 28) + 1).padStart(2, "0");
    const checkIn = `2031-01-${day}`;
    const checkOut = new Date(`${checkIn}T00:00:00.000Z`);
    checkOut.setUTCDate(checkOut.getUTCDate() + 2);
    const createdAt = new Date(Date.UTC(2030, 0, 1) + id * 1000).toISOString();
    rows.push(`(${id}, ${userId}, '${hotel}', '${checkIn}', '${checkOut.toISOString().slice(0, 10)}', '${status}', '${createdAt}', ${id * 100})`);
  }
  await run(`
    INSERT INTO bookings (id, user_id, hotel_name, check_in, check_out, status, created_at, amount)
    VALUES ${rows.join(",")}
  `);
  await run("INSERT INTO hotel_refunds (booking_id, status) VALUES (1200, 'processed')");
  history = createBookingHistoryService({ run, get, all });
  await history.initialize();
});

after(async () => {
  if (db) await new Promise((resolve, reject) => db.close((error) => error ? reject(error) : resolve()));
});

test("booking history paginates on the server and scopes totals to the authenticated user", async () => {
  const firstPage = await history.getPage(1, { page: "1", pageSize: "25" });
  assert.equal(firstPage.totalCount, 2500);
  assert.equal(firstPage.currentPage, 1);
  assert.equal(firstPage.totalPages, 100);
  assert.equal(firstPage.pageSize, 25);
  assert.equal(firstPage.bookings.length, 25);
  assert.equal(firstPage.bookings[0].id, 5000);
  assert.ok(firstPage.bookings.every((booking) => booking.id % 2 === 0));

  const finalPage = await history.getPage(1, { page: "100", pageSize: "25" });
  assert.equal(finalPage.bookings.length, 25);
  assert.equal(finalPage.bookings.at(-1).id, 2);
  const otherUser = await history.getPage(2, { pageSize: "25" });
  assert.equal(otherUser.totalCount, 2500);
  assert.ok(otherUser.bookings.every((booking) => booking.id % 2 === 1));
});

test("search, hotel, status, date range and sort work together", async () => {
  const result = await history.getPage(1, {
    page: "1",
    pageSize: "3",
    search: "Harbor",
    hotel: "Harbor",
    status: "confirmed",
    checkInFrom: "2031-01-05",
    checkInTo: "2031-01-05",
    checkOutFrom: "2031-01-07",
    checkOutTo: "2031-01-07",
    sort: "oldest",
  });
  const expectedIds = [];
  for (let id = 1; id <= 5000; id += 1) {
    if (id % 2 === 0 && id % 4 === 0 && id % 3 === 0 && id % 28 === 4) {
      expectedIds.push(id);
    }
  }
  assert.equal(result.totalCount, expectedIds.length);
  assert.equal(result.totalPages, Math.ceil(expectedIds.length / 3));
  assert.deepEqual(result.bookings.map(({ id }) => id), expectedIds.slice(0, 3));
  assert.ok(result.bookings.every((booking) => (
    booking.hotel_name === "Harbor Hotel" &&
    booking.status === "confirmed" &&
    booking.check_in === "2031-01-05" &&
    booking.check_out === "2031-01-07"
  )));

  const byId = await history.getPage(1, { search: "1200" });
  assert.equal(byId.totalCount, 1);
  assert.equal(byId.bookings[0].id, 1200);
  assert.equal(byId.bookings[0].refund_status, "processed");

  const byDisplayedId = await history.getPage(1, { search: "BK-1200" });
  assert.equal(byDisplayedId.totalCount, 1);
  assert.equal(byDisplayedId.bookings[0].id, 1200);
});

test("oldest sorting is deterministic and out-of-range pages are clamped", async () => {
  const oldest = await history.getPage(2, { pageSize: "4", sort: "oldest" });
  assert.deepEqual(oldest.bookings.map(({ id }) => id), [1, 3, 5, 7]);

  const beyondEnd = await history.getPage(1, { page: "999", pageSize: "100" });
  assert.equal(beyondEnd.currentPage, beyondEnd.totalPages);
  assert.equal(beyondEnd.bookings.length, 100);
});

test("invalid pagination, sorting and date filters are rejected", async () => {
  await assert.rejects(history.getPage(1, { page: "0" }), (error) => error.status === 400);
  await assert.rejects(history.getPage(1, { pageSize: "101" }), (error) => error.status === 400);
  await assert.rejects(history.getPage(1, { sort: "random" }), (error) => error.status === 400);
  await assert.rejects(history.getPage(1, { checkInFrom: "2031-02-30" }), (error) => error.status === 400);
  await assert.rejects(
    history.getPage(1, { checkInFrom: "2031-01-10", checkInTo: "2031-01-01" }),
    (error) => error.status === 400
  );
});

test("booking history indexes support user, status, hotel and stay-date queries", async () => {
  const indexes = await all("PRAGMA index_list(bookings)");
  const names = new Set(indexes.map(({ name }) => name));
  assert.ok(names.has("bookings_user_created_idx"));
  assert.ok(names.has("bookings_user_status_created_idx"));
  assert.ok(names.has("bookings_user_checkin_created_idx"));
  assert.ok(names.has("bookings_user_checkout_created_idx"));

  const refundIndexes = await all("PRAGMA index_list(hotel_refunds)");
  assert.ok(refundIndexes.some(({ name }) => name === "hotel_refunds_booking_idx"));

  const pagePlan = await all(
    `EXPLAIN QUERY PLAN
     SELECT id FROM bookings
     WHERE user_id = ?
     ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
    [1, 10, 0]
  );
  assert.ok(pagePlan.some(({ detail }) => detail.includes("bookings_user_created_idx")));

  const statusPlan = await all(
    `EXPLAIN QUERY PLAN
     SELECT id FROM bookings
     WHERE user_id = ? AND status = ?
     ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
    [1, "confirmed", 10, 0]
  );
  assert.ok(statusPlan.some(({ detail }) => detail.includes("bookings_user_status_created_idx")));
});
