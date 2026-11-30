const assert = require("node:assert/strict");
const { after, before, beforeEach, test } = require("node:test");
const sqlite3 = require("sqlite3").verbose();
const { createHotelbedsAdapter } = require("../suppliers/providers/hotelbedsAdapter");
const { createSupplierConfiguration } = require("../suppliers/supplierFactory");
const { createSupplierService } = require("../suppliers/supplierService");
const { createBookingHistoryService } = require("../bookingHistory");

let db;
let service;
let adapterState;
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

function createTestAdapter() {
  return {
    searchHotels: async () => [{
      supplierHotelId: "HB-001",
      hotelName: "Supplier Hotel",
      destinationName: "Test City",
      zoneName: "Central",
      latitude: 10,
      longitude: 20,
      roomId: "DBL.ST",
      roomName: "Double Standard",
      rateId: "rate-key-1",
      rateType: "RECHECK",
      rateClass: "REFUNDABLE",
      paymentType: adapterState.paymentType,
      price: 100,
      priceSource: "sellingRate",
      currency: "EUR",
      allotment: 2,
      taxes: { taxes: [] },
      cancellationPolicies: [{ amount: "20", from: "2030-01-01T00:00:00Z" }],
      boardName: "ROOM ONLY",
    }],
    getHotelDetails: async hotelCode => ({
      supplierHotelId: String(hotelCode),
      name: "Supplier Hotel",
      address: "Test Street, Test City",
      description: "Test content",
      images: ["https://photos.example/hotel.jpg"],
      facilities: [],
    }),
    checkRate: async () => ({
      supplierHotelId: "HB-001",
      roomId: "DBL.ST",
      roomName: "Double Standard",
      rateId: "rate-key-checked",
      rateType: "BOOKABLE",
      rateClass: "REFUNDABLE",
      paymentType: adapterState.paymentType,
      price: adapterState.price,
      priceSource: "sellingRate",
      currency: adapterState.currency,
      allotment: adapterState.allotment,
      taxes: { taxes: [] },
      cancellationPolicies: [{ amount: "20", from: "2030-01-01T00:00:00Z" }],
      boardName: "ROOM ONLY",
    }),
    createBooking: async payload => {
      adapterState.createCalls += 1;
      adapterState.lastBookingPayload = payload;
      if (adapterState.failBooking) {
        throw Object.assign(new Error("Simulated ambiguous timeout"), { code: "SUPPLIER_UNAVAILABLE" });
      }
      return {
        booking: {
          reference: `HB-${adapterState.createCalls}`,
          status: "CONFIRMED",
          totalSellingRate: String(adapterState.bookingAmount ?? adapterState.price),
          currency: adapterState.currency,
        },
      };
    },
    getBooking: async reference => ({
      booking: { reference, status: adapterState.bookingStatus },
    }),
    cancelBooking: async reference => {
      adapterState.cancelCalls += 1;
      if (adapterState.failCancellation) {
        throw Object.assign(new Error("Simulated cancellation timeout"), { code: "SUPPLIER_UNAVAILABLE" });
      }
      adapterState.bookingStatus = "CANCELLED";
      return {
        booking: {
          reference,
          status: "CANCELLED",
          cancellationReference: "CXL-1",
          hotel: { cancellationAmount: "0", currency: "EUR" },
        },
      };
    },
  };
}

function futureDate(offset) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

const criteria = () => ({
  destination: "Test City",
  latitude: 10,
  longitude: 20,
  checkIn: futureDate(10),
  checkOut: futureDate(12),
  adults: 2,
  rooms: 1,
});
const guests = [
  { firstName: "Ava", lastName: "Example" },
  { firstName: "Sam", lastName: "Example" },
];

before(async () => {
  db = new sqlite3.Database(":memory:");
  await run("PRAGMA foreign_keys = ON");
  await run("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, email TEXT)");
  await run("INSERT INTO users (id, name, email) VALUES (1, 'User One', 'one@example.test'), (2, 'User Two', 'two@example.test')");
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
      razorpay_order_id TEXT,
      razorpay_payment_id TEXT,
      status TEXT NOT NULL DEFAULT 'confirmed',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      reservation_id TEXT,
      room_type_id INTEGER,
      room_quantity INTEGER,
      payment_status TEXT,
      cancellation_status TEXT
    )
  `);
  await run("CREATE TABLE hotel_refunds (id INTEGER PRIMARY KEY, booking_id INTEGER, status TEXT)");
  await createBookingHistoryService({ run, get, all }).initialize();
});

beforeEach(async () => {
  adapterState = {
    price: 100,
    bookingAmount: null,
    currency: "EUR",
    paymentType: "AT_HOTEL",
    allotment: 2,
    bookingStatus: "CONFIRMED",
    createCalls: 0,
    cancelCalls: 0,
    lastBookingPayload: null,
  };
  service = createSupplierService({
    run,
    get,
    all,
    configuration: {
      enabled: true,
      mode: "evaluation",
      adapter: createTestAdapter(),
    },
  });
  await service.initialize();
  await run("DELETE FROM hotel_supplier_cancellations");
  await run("DELETE FROM hotel_supplier_bookings");
  await run("DELETE FROM hotel_supplier_offers");
  await run("DELETE FROM bookings");
});

after(async () => {
  if (db) await new Promise((resolve, reject) => db.close(error => error ? reject(error) : resolve()));
});

test("evaluation bookings are clearly labeled, user scoped, and cancellable through supplier lifecycle", async () => {
  const [offer] = await service.search(1, criteria());
  const details = await service.getOfferDetails(1, offer.id);
  assert.equal(details.content.address, "Test Street, Test City");
  assert.equal(details.content.images[0], "https://photos.example/hotel.jpg");
  await assert.rejects(service.getOffer(2, offer.id), error => error.status === 404);

  const result = await service.book(1, offer.id, { guests, acceptPrice: true });
  assert.equal(result.supplierMode, "evaluation");
  assert.match(result.evaluationNotice, /not a real property reservation/i);
  assert.equal(result.status, "confirmed");
  assert.equal(adapterState.createCalls, 1);
  await assert.rejects(service.book(1, offer.id, { guests, acceptPrice: true }), error => error.status === 409);

  const historyRow = await get("SELECT * FROM bookings WHERE id = ?", [result.bookingId]);
  assert.equal(historyRow.booking_source, "hotelbeds_evaluation");
  assert.equal(historyRow.supplier_status, "evaluation_confirmed");
  assert.equal(historyRow.supplier_currency, "EUR");
  await assert.rejects(service.getUserBooking(2, result.bookingId), error => error.status === 404);
  const history = createBookingHistoryService({ run, get, all });
  const userHistory = await history.getPage(1, { page: "1", pageSize: "10" });
  assert.equal(userHistory.totalCount, 1);
  assert.equal(userHistory.bookings[0].supplier_mode, "evaluation");
  assert.equal((await history.getPage(2, { pageSize: "10" })).totalCount, 0);
  const cancellation = await service.cancel(1, result.bookingId);
  assert.equal(cancellation.status, "cancelled");
  assert.equal(cancellation.cancellationAmount, 0);
  assert.equal((await get("SELECT status FROM bookings WHERE id = ?", [result.bookingId])).status, "cancelled");
  await assert.rejects(service.cancel(1, result.bookingId), error => error.status === 409);
  assert.equal(adapterState.cancelCalls, 1);
});

test("supplier price changes stop booking until the customer takes a new action", async () => {
  const [offer] = await service.search(1, criteria());
  adapterState.price = 115;
  await assert.rejects(
    service.book(1, offer.id, { guests, acceptPrice: true }),
    error => error.status === 409 && error.priceChanged === true && error.offer.price === 115
  );
  assert.equal(adapterState.createCalls, 0);
  const result = await service.book(1, offer.id, { guests, acceptPrice: true });
  assert.equal(result.amount, 115);
  assert.equal(adapterState.createCalls, 1);
});

test("search and booking preserve adult, child-age, and multi-room occupancy", async () => {
  const [offer] = await service.search(1, {
    ...criteria(),
    children: 1,
    childAges: [8],
    rooms: 2,
  });
  assert.equal(offer.children, 1);
  assert.deepEqual(offer.childAges, [8]);
  const multiRoomGuests = [
    { firstName: "Ava", lastName: "Example" },
    { firstName: "Sam", lastName: "Example" },
    { firstName: "Max", lastName: "Example" },
    { firstName: "Lee", lastName: "Example" },
    { firstName: "Kim", lastName: "Example" },
    { firstName: "Mia", lastName: "Example" },
  ];
  await service.book(1, offer.id, { guests: multiRoomGuests, acceptPrice: true });
  assert.deepEqual(
    adapterState.lastBookingPayload.rooms[0].paxes.map(({ roomId, type, age }) => ({ roomId, type, age })),
    [
      { roomId: 1, type: "AD", age: undefined },
      { roomId: 1, type: "AD", age: undefined },
      { roomId: 1, type: "CH", age: 8 },
      { roomId: 2, type: "AD", age: undefined },
      { roomId: 2, type: "AD", age: undefined },
      { roomId: 2, type: "CH", age: 8 },
    ]
  );
});

test("supplier-confirmed total changes are recorded and shown as an explicit exception", async () => {
  const [offer] = await service.search(1, criteria());
  adapterState.bookingAmount = 112;
  const result = await service.book(1, offer.id, { guests, acceptPrice: true });
  assert.equal(result.amount, 112);
  assert.match(result.priceMismatchNotice, /different total/i);
  const booking = await get("SELECT amount, supplier_amount, supplier_status FROM bookings WHERE id = ?", [result.bookingId]);
  assert.equal(booking.amount, 112);
  assert.equal(booking.supplier_amount, 112);
  assert.equal(booking.supplier_status, "evaluation_price_mismatch");
});

test("AT_WEB rates are rejected without creating a booking", async () => {
  adapterState.paymentType = "AT_WEB";
  const [offer] = await service.search(1, criteria());
  await assert.rejects(service.book(1, offer.id, { guests, acceptPrice: true }), error => error.status === 422);
  assert.equal((await get("SELECT COUNT(*) AS count FROM bookings")).count, 0);
});

test("only one concurrent request can submit the same supplier offer", async () => {
  const [offer] = await service.search(1, criteria());
  const results = await Promise.allSettled([
    service.book(1, offer.id, { guests, acceptPrice: true }),
    service.book(1, offer.id, { guests, acceptPrice: true }),
  ]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(results.filter(result => result.status === "rejected").length, 1);
  assert.equal(adapterState.createCalls, 1);
});

test("expired offers cannot be rechecked or booked", async () => {
  const [offer] = await service.search(1, criteria());
  await run("UPDATE hotel_supplier_offers SET expires_at = ? WHERE id = ?", [
    new Date(Date.now() - 1000).toISOString(),
    offer.id,
  ]);
  await assert.rejects(service.recheckOffer(1, offer.id), error => error.status === 409);
  await assert.rejects(service.book(1, offer.id, { guests, acceptPrice: true }), error => error.status === 409);
});

test("ambiguous supplier booking outcomes are stored and cannot be submitted twice", async () => {
  const [offer] = await service.search(1, criteria());
  adapterState.failBooking = true;
  let bookingId;
  await assert.rejects(
    service.book(1, offer.id, { guests, acceptPrice: true }),
    error => {
      bookingId = error.bookingId;
      return error.status === 502;
    }
  );
  assert.ok(bookingId);
  assert.equal((await get("SELECT supplier_status FROM bookings WHERE id = ?", [bookingId])).supplier_status, "unknown");
  await assert.rejects(service.book(1, offer.id, { guests, acceptPrice: true }), error => error.status === 409);
  assert.equal(adapterState.createCalls, 1);
});

test("ambiguous supplier cancellation outcomes are recorded and not retried automatically", async () => {
  const [offer] = await service.search(1, criteria());
  const result = await service.book(1, offer.id, { guests, acceptPrice: true });
  adapterState.failCancellation = true;
  await assert.rejects(service.cancel(1, result.bookingId), error => error.status === 502);
  assert.equal(
    (await get("SELECT supplier_cancellation_status FROM bookings WHERE id = ?", [result.bookingId])).supplier_cancellation_status,
    "unknown"
  );
  await assert.rejects(service.cancel(1, result.bookingId), error => error.status === 409);
  assert.equal(adapterState.cancelCalls, 1);
});

test("supplier configuration defaults to disabled and blocks mock mode in production", async () => {
  const configuration = createSupplierConfiguration({ NODE_ENV: "test" });
  const disabledService = createSupplierService({ run, get, all, configuration });
  assert.equal(disabledService.getStatus().enabled, false);
  await assert.rejects(disabledService.search(1, criteria()), error => error.status === 503);
  const uncredentialedEvaluation = createSupplierConfiguration({
    NODE_ENV: "test",
    HOTEL_SUPPLIER_MODE: "evaluation",
  });
  assert.equal(uncredentialedEvaluation.enabled, false);
  assert.match(uncredentialedEvaluation.reason, /credentials are not configured/);
  assert.throws(
    () => createSupplierConfiguration({ HOTEL_SUPPLIER_MODE: "mock", NODE_ENV: "production" }),
    /not permitted in production/
  );
});

test("mock-mode bookings remain visibly simulated and never use Hotelbeds credentials", async () => {
  const mockConfiguration = createSupplierConfiguration({
    NODE_ENV: "test",
    HOTEL_SUPPLIER_MODE: "mock",
  });
  const mockService = createSupplierService({ run, get, all, configuration: mockConfiguration });
  await mockService.initialize();
  const [offer] = await mockService.search(2, criteria());
  const result = await mockService.book(2, offer.id, { guests, acceptPrice: true });
  assert.equal(result.supplierMode, "mock");
  assert.match(result.mockNotice, /simulation only/i);
  const booking = await get("SELECT booking_source, supplier_status FROM bookings WHERE id = ?", [result.bookingId]);
  assert.equal(booking.booking_source, "hotelbeds_mock");
  assert.equal(booking.supplier_status, "simulated");
});

test("supplier metadata migration preserves existing internal booking data", async () => {
  const migrationDb = new sqlite3.Database(":memory:");
  const migrationRun = (sql, params = []) => new Promise((resolve, reject) => {
    migrationDb.run(sql, params, function onRun(error) {
      if (error) reject(error);
      else resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
  const migrationGet = (sql, params = []) => new Promise((resolve, reject) => {
    migrationDb.get(sql, params, (error, row) => error ? reject(error) : resolve(row));
  });
  const migrationAll = (sql, params = []) => new Promise((resolve, reject) => {
    migrationDb.all(sql, params, (error, rows) => error ? reject(error) : resolve(rows));
  });
  try {
    await migrationRun(`
      CREATE TABLE bookings (
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL,
        hotel_name TEXT NOT NULL,
        check_in TEXT NOT NULL,
        check_out TEXT NOT NULL,
        amount REAL NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL
      )
    `);
    await migrationRun("CREATE TABLE hotel_refunds (id INTEGER PRIMARY KEY, booking_id INTEGER, status TEXT)");
    const inserted = await migrationRun(`
      INSERT INTO bookings (user_id, hotel_name, check_in, check_out, amount, status, created_at)
      VALUES (1, 'Legacy Internal Hotel', ?, ?, 250000, 'confirmed', '2030-01-01')
    `, [futureDate(20), futureDate(22)]);
    await createBookingHistoryService({
      run: migrationRun,
      get: migrationGet,
      all: migrationAll,
    }).initialize();
    const booking = await migrationGet("SELECT * FROM bookings WHERE id = ?", [inserted.lastID]);
    assert.equal(booking.hotel_name, "Legacy Internal Hotel");
    assert.equal(booking.amount, 250000);
    assert.equal(booking.booking_source, "internal");
    assert.equal(booking.supplier_name, null);
  } finally {
    await new Promise((resolve, reject) => migrationDb.close(error => error ? reject(error) : resolve()));
  }
});

test("Hotelbeds adapter signs requests and maps official availability and content response fields", async () => {
  const calls = [];
  const hotel = {
    code: 123,
    name: "Official Supplier Hotel",
    destinationName: "Madrid",
    zoneName: "Center",
    latitude: "40.4",
    longitude: "-3.6",
    currency: "EUR",
    rooms: [{
      code: "DBL.ST",
      name: "Double Standard",
      rates: [{
        rateKey: "official-rate-key",
        rateType: "RECHECK",
        rateClass: "NOR",
        paymentType: "AT_HOTEL",
        net: "80.00",
        sellingRate: "100.00",
        allotment: 2,
        boardName: "ROOM ONLY",
        cancellationPolicies: [{ amount: "100.00", from: "2030-01-01T00:00:00Z" }],
        taxes: { allIncluded: true },
      }],
    }],
  };
  const adapter = createHotelbedsAdapter({
    apiKey: "test-key",
    apiSecret: "test-secret",
    mode: "evaluation",
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      if (url.includes("/hotel-content-api/")) {
        return { ok: true, status: 200, json: async () => ({ hotel: {
          code: 123,
          name: { content: "Official Supplier Hotel" },
          address: { content: "1 Test Street" },
          city: { content: "Madrid" },
          country: { description: { content: "Spain" } },
          images: [{ path: "00/000123/example.jpg", visualOrder: 1 }],
        } }) };
      }
      if (url.includes("/checkrates")) {
        return { ok: true, status: 200, json: async () => ({ hotel }) };
      }
      if (url.includes("/hotels")) {
        return { ok: true, status: 200, json: async () => ({ hotels: { hotels: [hotel] } }) };
      }
      return { ok: true, status: 200, json: async () => ({ booking: { reference: "HB-1", status: "CONFIRMED" } }) };
    },
  });

  const found = await adapter.searchHotels({
    checkIn: futureDate(10),
    checkOut: futureDate(12),
    adults: 2,
    children: 1,
    childAges: [8],
    rooms: 1,
    latitude: 40.4,
    longitude: -3.6,
  });
  assert.equal(found[0].price, 100);
  assert.equal(found[0].currency, "EUR");
  assert.equal(found[0].paymentType, "AT_HOTEL");
  assert.equal(found[0].rateId, "official-rate-key");
  assert.equal(found[0].priceBreakdown.net, 80);
  assert.equal(JSON.parse(calls[0].options.body).occupancies[0].rooms, 1);
  assert.deepEqual(JSON.parse(calls[0].options.body).occupancies[0].paxes, [{ type: "CH", age: 8 }]);
  const checked = await adapter.checkRate("official-rate-key");
  assert.equal(checked.rateId, "official-rate-key");
  const details = await adapter.getHotelDetails("123");
  assert.equal(details.address, "1 Test Street, Madrid, Spain");
  assert.equal(details.images[0], "https://photos.hotelbeds.com/giata/00/000123/example.jpg");
  assert.match(calls[0].options.headers["X-Signature"], /^[a-f0-9]{64}$/);
  assert.equal(calls[0].options.headers["Api-key"], "test-key");
});
