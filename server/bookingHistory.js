const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 100;
const MAX_SEARCH_LENGTH = 100;

function invalidQuery(message) {
  return Object.assign(new Error(message), { status: 400 });
}

function readText(value, name, maxLength = MAX_SEARCH_LENGTH) {
  if (value === undefined) return "";
  if (typeof value !== "string" || value.length > maxLength) {
    throw invalidQuery(`Invalid ${name} filter.`);
  }
  return value.trim();
}

function readDate(value, name) {
  const date = readText(value, name, 10);
  if (!date) return "";
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw invalidQuery(`Invalid ${name} date.`);
  }
  return date;
}

function readPositiveInteger(value, name, fallback, max = Number.MAX_SAFE_INTEGER) {
  if (value === undefined || value === "") return fallback;
  if (typeof value !== "string" || !/^\d+$/.test(value)) {
    throw invalidQuery(`Invalid ${name}.`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) {
    throw invalidQuery(`Invalid ${name}.`);
  }
  return parsed;
}

function escapeLike(value) {
  return value.replace(/[\\%_]/g, "\\$&");
}

function parseBookingHistoryQuery(query) {
  const pageSize = readPositiveInteger(
    query.pageSize,
    "page size",
    DEFAULT_PAGE_SIZE,
    MAX_PAGE_SIZE
  );
  const sort = query.sort === undefined ? "newest" : query.sort;
  if (sort !== "newest" && sort !== "oldest") {
    throw invalidQuery("Sort must be newest or oldest.");
  }

  const search = readText(query.search, "search");
  const hotel = readText(query.hotel, "hotel");
  const status = readText(query.status, "status", 40);
  const checkInFrom = readDate(query.checkInFrom, "check-in from");
  const checkInTo = readDate(query.checkInTo, "check-in to");
  const checkOutFrom = readDate(query.checkOutFrom, "check-out from");
  const checkOutTo = readDate(query.checkOutTo, "check-out to");

  if ((checkInFrom && checkInTo && checkInFrom > checkInTo) ||
      (checkOutFrom && checkOutTo && checkOutFrom > checkOutTo)) {
    throw invalidQuery("Booking date ranges must be in chronological order.");
  }

  return {
    page: readPositiveInteger(query.page, "page", 1),
    pageSize,
    sort,
    search,
    hotel,
    status,
    checkInFrom,
    checkInTo,
    checkOutFrom,
    checkOutTo,
  };
}

function createBookingHistoryService({ run, get, all }) {
  async function initialize() {
    const bookingColumns = await all("PRAGMA table_info(bookings)");
    const existingColumns = new Set(bookingColumns.map(column => column.name));
    const supplierColumns = [
      ["booking_source", "TEXT NOT NULL DEFAULT 'internal'"],
      ["supplier_name", "TEXT"],
      ["supplier_mode", "TEXT"],
      ["supplier_booking_ref", "TEXT"],
      ["supplier_payment_type", "TEXT"],
      ["supplier_amount", "REAL"],
      ["supplier_currency", "TEXT"],
      ["supplier_status", "TEXT"],
      ["supplier_cancellation_status", "TEXT"],
      ["supplier_cancellation_amount", "REAL"],
      ["supplier_cancellation_currency", "TEXT"],
    ];
    for (const [name, definition] of supplierColumns) {
      if (!existingColumns.has(name)) {
        await run(`ALTER TABLE bookings ADD COLUMN ${name} ${definition}`);
      }
    }

    await run(`
      CREATE INDEX IF NOT EXISTS bookings_user_created_idx
      ON bookings(user_id, created_at DESC, id DESC)
    `);
    await run(`
      CREATE INDEX IF NOT EXISTS bookings_user_status_created_idx
      ON bookings(user_id, status, created_at DESC, id DESC)
    `);
    await run(`
      CREATE INDEX IF NOT EXISTS bookings_user_checkin_created_idx
      ON bookings(user_id, check_in, created_at DESC, id DESC)
    `);
    await run(`
      CREATE INDEX IF NOT EXISTS bookings_user_checkout_created_idx
      ON bookings(user_id, check_out, created_at DESC, id DESC)
    `);
    await run(`
      CREATE INDEX IF NOT EXISTS hotel_refunds_booking_idx
      ON hotel_refunds(booking_id, id DESC)
    `);
  }

  async function getPage(userId, query) {
    const filters = parseBookingHistoryQuery(query);
    const clauses = ["b.user_id = ?"];
    const parameters = [userId];

    if (filters.search) {
      clauses.push(`(
        CAST(b.id AS TEXT) = ?
        OR b.hotel_name LIKE ? ESCAPE '\\' COLLATE NOCASE
      )`);
      const bookingId = filters.search.match(/^BK-(\d+)$/i)?.[1] || filters.search;
      parameters.push(bookingId, `${escapeLike(filters.search)}%`);
    }
    if (filters.hotel) {
      clauses.push("b.hotel_name LIKE ? ESCAPE '\\' COLLATE NOCASE");
      parameters.push(`${escapeLike(filters.hotel)}%`);
    }
    if (filters.status) {
      clauses.push("b.status = ?");
      parameters.push(filters.status);
    }
    if (filters.checkInFrom) {
      clauses.push("b.check_in >= ?");
      parameters.push(filters.checkInFrom);
    }
    if (filters.checkInTo) {
      clauses.push("b.check_in <= ?");
      parameters.push(filters.checkInTo);
    }
    if (filters.checkOutFrom) {
      clauses.push("b.check_out >= ?");
      parameters.push(filters.checkOutFrom);
    }
    if (filters.checkOutTo) {
      clauses.push("b.check_out <= ?");
      parameters.push(filters.checkOutTo);
    }

    const where = clauses.join(" AND ");
    const count = await get(
      `SELECT COUNT(*) AS total_count FROM bookings b WHERE ${where}`,
      parameters
    );
    const totalCount = count.total_count;
    const totalPages = Math.ceil(totalCount / filters.pageSize);
    const currentPage = totalPages === 0 ? 1 : Math.min(filters.page, totalPages);
    const offset = (currentPage - 1) * filters.pageSize;
    const direction = filters.sort === "newest" ? "DESC" : "ASC";
    const bookings = await all(
      `SELECT b.id, b.customer_name, b.customer_email, b.customer_contact,
              b.hotel_name, b.hotel_location, b.hotel_image, b.check_in, b.check_out, b.amount,
              b.razorpay_order_id, b.razorpay_payment_id, b.status, b.created_at,
              b.reservation_id, b.room_type_id, b.room_quantity, b.payment_status,
              b.cancellation_status, b.booking_source, b.supplier_name, b.supplier_mode,
              b.supplier_booking_ref, b.supplier_payment_type, b.supplier_amount,
              b.supplier_currency, b.supplier_status, b.supplier_cancellation_status,
              b.supplier_cancellation_amount, b.supplier_cancellation_currency,
              (SELECT r.status FROM hotel_refunds r
               WHERE r.booking_id = b.id ORDER BY r.id DESC LIMIT 1) AS refund_status
       FROM bookings b
       WHERE ${where}
       ORDER BY b.created_at ${direction}, b.id ${direction}
       LIMIT ? OFFSET ?`,
      [...parameters, filters.pageSize, offset]
    );

    return {
      bookings,
      totalCount,
      currentPage,
      totalPages,
      pageSize: filters.pageSize,
    };
  }

  return { initialize, getPage };
}

module.exports = {
  createBookingHistoryService,
  parseBookingHistoryQuery,
};
