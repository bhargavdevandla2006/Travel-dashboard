const crypto = require("crypto");

const OFFER_TTL_MINUTES = 10;

function supplierError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function parseInteger(value, name, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw supplierError(`${name} must be an integer from ${min} to ${max}.`);
  }
  return value;
}

function parseDate(value, name) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw supplierError(`${name} must be a valid YYYY-MM-DD date.`);
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw supplierError(`${name} must be a valid YYYY-MM-DD date.`);
  }
  return value;
}

function parseSearchCriteria(input = {}) {
  const destination = typeof input.destination === "string" ? input.destination.trim() : "";
  if (!destination || destination.length > 120) {
    throw supplierError("Enter a destination with at most 120 characters.");
  }
  const checkIn = parseDate(input.checkIn, "Check-in");
  const checkOut = parseDate(input.checkOut, "Check-out");
  const today = new Date().toISOString().slice(0, 10);
  if (checkIn < today || checkOut <= checkIn) {
    throw supplierError("Choose a future check-in date and a later check-out date.");
  }
  const adults = parseInteger(input.adults, "Adults per room", 1, 8);
  const rooms = parseInteger(input.rooms, "Rooms", 1, 5);
  const children = parseInteger(input.children ?? 0, "Children per room", 0, 4);
  const childAges = input.childAges ?? [];
  if (!Array.isArray(childAges) || childAges.length !== children ||
      childAges.some(age => !Number.isInteger(age) || age < 0 || age > 17)) {
    throw supplierError("Enter one valid age (0 to 17) for each child.");
  }
  const latitude = Number(input.latitude);
  const longitude = Number(input.longitude);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    throw supplierError("A valid destination location is required.");
  }
  return { destination, checkIn, checkOut, adults, children, childAges, rooms, latitude, longitude };
}

function parseGuests(input, guestCount) {
  if (!Array.isArray(input) || input.length !== guestCount) {
    throw supplierError(`Provide the names of all ${guestCount} adult guest${guestCount === 1 ? "" : "s"}.`);
  }
  return input.map((guest, index) => {
    const firstName = typeof guest?.firstName === "string" ? guest.firstName.trim() : "";
    const lastName = typeof guest?.lastName === "string" ? guest.lastName.trim() : "";
    if (!firstName || !lastName || firstName.length > 80 || lastName.length > 80) {
      throw supplierError(`Guest ${index + 1} needs a first and last name (up to 80 characters each).`);
    }
    return { firstName, lastName };
  });
}

function toOfferDto(row) {
  return {
    id: row.id,
    supplier: "Hotelbeds",
    supplierMode: row.mode,
    hotelId: row.hotel_id,
    hotelName: row.hotel_name,
    destinationName: row.destination_name,
    zoneName: row.zone_name,
    latitude: row.latitude,
    longitude: row.longitude,
    roomId: row.room_id,
    roomName: row.room_name,
    rateType: row.rate_type,
    rateClass: row.rate_class,
    paymentType: row.payment_type,
    price: row.price,
    priceSource: row.price_source,
    priceBreakdown: JSON.parse(row.price_breakdown_json || "null"),
    currency: row.currency,
    availableRooms: row.allotment,
    taxes: JSON.parse(row.taxes_json || "null"),
    cancellationPolicies: JSON.parse(row.cancellation_json || "[]"),
    boardName: row.board_name,
    checkIn: row.check_in,
    checkOut: row.check_out,
    adults: row.adults,
    children: row.children,
    childAges: JSON.parse(row.child_ages_json || "[]"),
    rooms: row.rooms,
    lastVerifiedAt: row.last_verified_at,
    expiresAt: row.expires_at,
    content: JSON.parse(row.content_json || "null"),
  };
}

function offerTermsChanged(offer, checked) {
  return offer.currency !== checked.currency ||
    Number(offer.price) !== Number(checked.price) ||
    offer.room_id !== String(checked.roomId ?? offer.room_id) ||
    offer.room_name !== String(checked.roomName ?? offer.room_name) ||
    offer.rate_class !== String(checked.rateClass ?? offer.rate_class) ||
    offer.payment_type !== String(checked.paymentType ?? offer.payment_type) ||
    offer.price_source !== String(checked.priceSource ?? offer.price_source) ||
    offer.board_name !== String(checked.boardName ?? offer.board_name) ||
    JSON.stringify(JSON.parse(offer.taxes_json || "null")) !== JSON.stringify(checked.taxes ?? null) ||
    JSON.stringify(JSON.parse(offer.price_breakdown_json || "null")) !== JSON.stringify(checked.priceBreakdown ?? null) ||
    JSON.stringify(JSON.parse(offer.cancellation_json || "[]")) !==
      JSON.stringify(checked.cancellationPolicies ?? []);
}

function createSupplierService({ run, get, all, configuration }) {
  async function cleanupExpiredOffers() {
    const now = new Date().toISOString();
    const retentionCutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    await run(`
      UPDATE hotel_supplier_offers SET status = 'expired'
      WHERE status = 'active' AND expires_at <= ?
    `, [now]);
    await run(`
      DELETE FROM hotel_supplier_offers
      WHERE status = 'expired' AND expires_at < ?
        AND NOT EXISTS (
          SELECT 1 FROM hotel_supplier_bookings b WHERE b.offer_id = hotel_supplier_offers.id
        )
    `, [retentionCutoff]);
  }

  async function initialize() {
    await run(`
      CREATE TABLE IF NOT EXISTS hotel_supplier_offers (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        mode TEXT NOT NULL,
        hotel_id TEXT NOT NULL,
        hotel_name TEXT NOT NULL,
        destination_name TEXT,
        zone_name TEXT,
        latitude REAL,
        longitude REAL,
        room_id TEXT,
        room_name TEXT NOT NULL,
        rate_key TEXT NOT NULL,
        rate_type TEXT,
        rate_class TEXT,
        payment_type TEXT,
        price REAL NOT NULL,
        price_source TEXT,
        price_breakdown_json TEXT,
        currency TEXT NOT NULL,
        allotment INTEGER NOT NULL DEFAULT 0,
        taxes_json TEXT,
        cancellation_json TEXT,
        board_name TEXT,
        check_in TEXT NOT NULL,
        check_out TEXT NOT NULL,
        adults INTEGER NOT NULL,
        children INTEGER NOT NULL DEFAULT 0,
        child_ages_json TEXT NOT NULL DEFAULT '[]',
        rooms INTEGER NOT NULL,
        content_json TEXT,
        last_verified_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id)
      )
    `);
    const offerColumns = new Set((await all("PRAGMA table_info(hotel_supplier_offers)")).map(column => column.name));
    const offerMigrations = [
      ["price_breakdown_json", "TEXT"],
      ["children", "INTEGER NOT NULL DEFAULT 0"],
      ["child_ages_json", "TEXT NOT NULL DEFAULT '[]'"],
    ];
    for (const [name, definition] of offerMigrations) {
      if (!offerColumns.has(name)) {
        await run(`ALTER TABLE hotel_supplier_offers ADD COLUMN ${name} ${definition}`);
      }
    }
    await run(`
      CREATE INDEX IF NOT EXISTS hotel_supplier_offers_user_status_idx
      ON hotel_supplier_offers(user_id, status, expires_at)
    `);
    await run(`
      CREATE TABLE IF NOT EXISTS hotel_supplier_bookings (
        id TEXT PRIMARY KEY,
        booking_id INTEGER NOT NULL UNIQUE,
        user_id INTEGER NOT NULL,
        offer_id TEXT NOT NULL,
        mode TEXT NOT NULL,
        supplier_booking_ref TEXT,
        client_reference TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL,
        payment_type TEXT NOT NULL,
        total REAL NOT NULL,
        currency TEXT NOT NULL,
        response_json TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (booking_id) REFERENCES bookings(id),
        FOREIGN KEY (user_id) REFERENCES users(id),
        FOREIGN KEY (offer_id) REFERENCES hotel_supplier_offers(id)
      )
    `);
    await run(`
      CREATE INDEX IF NOT EXISTS hotel_supplier_bookings_user_idx
      ON hotel_supplier_bookings(user_id, booking_id DESC)
    `);
    await run(`
      CREATE TABLE IF NOT EXISTS hotel_supplier_cancellations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        supplier_booking_id TEXT NOT NULL,
        status TEXT NOT NULL,
        response_json TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (supplier_booking_id) REFERENCES hotel_supplier_bookings(id)
      )
    `);
    await run(`
      CREATE INDEX IF NOT EXISTS hotel_supplier_cancellations_booking_idx
      ON hotel_supplier_cancellations(supplier_booking_id, id DESC)
    `);
    await cleanupExpiredOffers();
  }

  function getStatus() {
    return {
      enabled: Boolean(configuration.enabled),
      mode: configuration.mode,
      provider: configuration.enabled ? "Hotelbeds" : null,
      reason: configuration.reason,
    };
  }

  async function search(userId, input) {
    if (!configuration.enabled) {
      throw supplierError("Hotel supplier search is disabled until valid Hotelbeds credentials and mode are configured.", 503);
    }
    const criteria = parseSearchCriteria(input);
    await cleanupExpiredOffers();
    const results = await configuration.adapter.searchHotels(criteria);
    const now = new Date();
    const lastVerifiedAt = now.toISOString();
    const expiresAt = new Date(now.getTime() + OFFER_TTL_MINUTES * 60 * 1000).toISOString();
    const offers = [];

    for (const result of results.slice(0, 100)) {
      if (!result.supplierHotelId || !result.rateId || !result.currency ||
          !Number.isFinite(Number(result.price)) || Number(result.price) < 0 ||
          !result.hotelName || !result.roomName) {
        continue;
      }
      const id = crypto.randomUUID();
      await run(`
        INSERT INTO hotel_supplier_offers (
          id, user_id, mode, hotel_id, hotel_name, destination_name, zone_name,
          latitude, longitude, room_id, room_name, rate_key, rate_type, rate_class,
          payment_type, price, price_source, price_breakdown_json, currency, allotment, taxes_json,
          cancellation_json, board_name, check_in, check_out, adults, children,
          child_ages_json, rooms,
          last_verified_at, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        id, userId, configuration.mode, String(result.supplierHotelId), result.hotelName,
        result.destinationName ?? "", result.zoneName ?? "", result.latitude ?? null,
        result.longitude ?? null, result.roomId ?? "", result.roomName, String(result.rateId),
        result.rateType ?? "", result.rateClass ?? "", result.paymentType ?? "",
        Number(result.price), result.priceSource ?? "", JSON.stringify(result.priceBreakdown ?? null), result.currency,
        Math.max(0, Number(result.allotment) || 0), JSON.stringify(result.taxes ?? null),
        JSON.stringify(result.cancellationPolicies ?? []), result.boardName ?? "",
        criteria.checkIn, criteria.checkOut, criteria.adults, criteria.children,
        JSON.stringify(criteria.childAges), criteria.rooms,
        lastVerifiedAt, expiresAt,
      ]);
      offers.push({
        id,
        supplier: "Hotelbeds",
        supplierMode: configuration.mode,
        hotelId: String(result.supplierHotelId),
        hotelName: result.hotelName,
        destinationName: result.destinationName ?? "",
        zoneName: result.zoneName ?? "",
        roomName: result.roomName,
        rateType: result.rateType ?? "",
        rateClass: result.rateClass ?? "",
        paymentType: result.paymentType ?? "",
        price: Number(result.price),
        priceSource: result.priceSource ?? "",
        priceBreakdown: result.priceBreakdown ?? null,
        currency: result.currency,
        availableRooms: Math.max(0, Number(result.allotment) || 0),
        taxes: result.taxes ?? null,
        cancellationPolicies: result.cancellationPolicies ?? [],
        boardName: result.boardName ?? "",
        checkIn: criteria.checkIn,
        checkOut: criteria.checkOut,
        adults: criteria.adults,
        children: criteria.children,
        childAges: criteria.childAges,
        rooms: criteria.rooms,
        lastVerifiedAt,
        expiresAt,
        content: null,
      });
    }
    return offers;
  }

  async function getOffer(userId, offerId) {
    const offer = await get(
      "SELECT * FROM hotel_supplier_offers WHERE id = ? AND user_id = ?",
      [offerId, userId]
    );
    if (!offer) throw supplierError("Supplier offer was not found.", 404);
    return offer;
  }

  async function getOfferDetails(userId, offerId) {
    const offer = await getOffer(userId, offerId);
    if (Date.parse(offer.expires_at) <= Date.now()) {
      await run("UPDATE hotel_supplier_offers SET status = 'expired' WHERE id = ? AND status = 'active'", [offerId]);
      throw supplierError("This offer has expired. Search again to check current availability.", 409);
    }
    if (!configuration.enabled || offer.mode !== configuration.mode) {
      throw supplierError("The supplier offer is no longer available.", 409);
    }
    const content = await configuration.adapter.getHotelDetails(offer.hotel_id);
    await run("UPDATE hotel_supplier_offers SET content_json = ? WHERE id = ? AND user_id = ?", [
      JSON.stringify(content), offerId, userId,
    ]);
    return { ...toOfferDto({ ...offer, content_json: JSON.stringify(content) }), content };
  }

  async function refreshOffer(offer) {
    const checked = await configuration.adapter.checkRate(offer.rate_key);
    if (String(checked.supplierHotelId) !== offer.hotel_id) {
      throw supplierError("Supplier returned a different hotel for this rate. Please search again.", 409);
    }
    const changed = offerTermsChanged(offer, checked);
    const updatedAt = new Date().toISOString();
    await run(`
      UPDATE hotel_supplier_offers
      SET room_id = ?, room_name = ?, rate_type = ?, rate_class = ?, payment_type = ?,
          rate_key = ?, price = ?, price_source = ?, currency = ?, allotment = ?, taxes_json = ?,
          cancellation_json = ?, board_name = ?, price_breakdown_json = ?, last_verified_at = ?
      WHERE id = ?
    `, [
      checked.roomId ?? offer.room_id, checked.roomName ?? offer.room_name,
      checked.rateType ?? offer.rate_type, checked.rateClass ?? offer.rate_class,
      checked.paymentType ?? offer.payment_type, String(checked.rateId ?? offer.rate_key),
      Number(checked.price),
      checked.priceSource ?? offer.price_source, checked.currency,
      Math.max(0, Number(checked.allotment) || 0), JSON.stringify(checked.taxes ?? null),
      JSON.stringify(checked.cancellationPolicies ?? []), checked.boardName ?? offer.board_name,
      JSON.stringify(checked.priceBreakdown ?? null),
      updatedAt, offer.id,
    ]);
    const refreshed = await get(
      "SELECT * FROM hotel_supplier_offers WHERE id = ?",
      [offer.id]
    );
    return { offer: toOfferDto(refreshed), changed };
  }

  async function recheckOffer(userId, offerId) {
    if (!configuration.enabled) throw supplierError("Hotel supplier is disabled.", 503);
    const offer = await getOffer(userId, offerId);
    if (offer.status !== "active" || Date.parse(offer.expires_at) <= Date.now()) {
      throw supplierError("This offer has expired. Search again to check current availability.", 409);
    }
    const result = await refreshOffer(offer);
    return { ...result, requiresApproval: result.changed };
  }

  async function book(userId, offerId, input) {
    if (!configuration.enabled) throw supplierError("Hotel supplier is disabled.", 503);
    const offer = await getOffer(userId, offerId);
    if (offer.status !== "active" || Date.parse(offer.expires_at) <= Date.now()) {
      throw supplierError("This offer has expired. Search again to check current availability.", 409);
    }
    const guestsPerRoom = offer.adults + offer.children;
    const guests = parseGuests(input.guests, guestsPerRoom * offer.rooms);
    const refreshed = await refreshOffer(offer);
    if (refreshed.changed) {
      throw Object.assign(
        supplierError("The supplier price or booking terms changed. Review the updated offer before booking.", 409),
        { offer: refreshed.offer, priceChanged: true }
      );
    }
    const currentOffer = await get("SELECT * FROM hotel_supplier_offers WHERE id = ?", [offerId]);
    if (input.acceptPrice !== true) {
      throw supplierError("Confirm the currently verified supplier price before booking.", 409);
    }
    if (refreshed.offer.availableRooms < currentOffer.rooms) {
      throw supplierError("The supplier no longer has enough rooms for this offer.", 409);
    }
    if (currentOffer.payment_type !== "AT_HOTEL" && configuration.mode !== "mock") {
      throw supplierError(
        "This rate requires supplier payment at booking (AT_WEB). TravelHub has no approved supplier settlement/card flow for it, so it cannot be booked here.",
        422
      );
    }

    const claim = await run(
      "UPDATE hotel_supplier_offers SET status = 'processing' WHERE id = ? AND user_id = ? AND status = 'active'",
      [offerId, userId]
    );
    if (claim.changes !== 1) {
      throw supplierError("This offer is already being booked or is no longer available.", 409);
    }

    const clientReference = `TH-${crypto.randomUUID()}`;
    const supplierBookingId = crypto.randomUUID();
    const holder = guests[0];
    const created = new Date().toISOString();
    let bookingInsert;
    try {
      bookingInsert = await run(`
        INSERT INTO bookings (
          user_id, customer_name, hotel_name, hotel_location, hotel_image,
          check_in, check_out, amount, status, created_at, booking_source,
          supplier_name, supplier_mode, supplier_payment_type, supplier_amount,
          supplier_currency, supplier_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, 'Hotelbeds', ?, ?, ?, ?, 'processing')
      `, [
        userId, `${holder.firstName} ${holder.lastName}`, currentOffer.hotel_name,
        [currentOffer.zone_name, currentOffer.destination_name].filter(Boolean).join(", "),
        JSON.parse(currentOffer.content_json || "null")?.images?.[0] ?? null,
        currentOffer.check_in, currentOffer.check_out, Number(currentOffer.price), created,
        configuration.mode === "mock" ? "hotelbeds_mock" :
          configuration.mode === "evaluation" ? "hotelbeds_evaluation" : "hotelbeds_production",
        configuration.mode, currentOffer.payment_type, Number(currentOffer.price), currentOffer.currency,
      ]);
      await run(`
        INSERT INTO hotel_supplier_bookings (
          id, booking_id, user_id, offer_id, mode, client_reference,
          status, payment_type, total, currency
        ) VALUES (?, ?, ?, ?, ?, ?, 'processing', ?, ?, ?)
      `, [
        supplierBookingId, bookingInsert.lastID, userId, offerId, configuration.mode,
        clientReference, currentOffer.payment_type, Number(currentOffer.price), currentOffer.currency,
      ]);
    } catch (error) {
      if (bookingInsert?.lastID) {
        await run(
          "UPDATE bookings SET status = 'failed', supplier_status = 'failed_before_submission' WHERE id = ?",
          [bookingInsert.lastID]
        );
      }
      await run("UPDATE hotel_supplier_offers SET status = 'active' WHERE id = ? AND status = 'processing'", [offerId]);
      throw error;
    }

    const rooms = [{
      rateKey: currentOffer.rate_key,
      paxes: guests.map((guest, index) => ({
        roomId: Math.floor(index / (currentOffer.adults + currentOffer.children)) + 1,
        type: index % (currentOffer.adults + currentOffer.children) < currentOffer.adults ? "AD" : "CH",
        name: guest.firstName,
        surname: guest.lastName,
        ...(index % (currentOffer.adults + currentOffer.children) >= currentOffer.adults
          ? { age: JSON.parse(currentOffer.child_ages_json || "[]")[index % (currentOffer.adults + currentOffer.children) - currentOffer.adults] }
          : {}),
      })),
    }];
    let supplierResult;
    try {
      supplierResult = await configuration.adapter.createBooking({
        holder: { name: holder.firstName, surname: holder.lastName },
        rooms,
        clientReference,
        tolerance: 0,
      });
    } catch (error) {
      await run(`
        UPDATE hotel_supplier_bookings SET status = 'unknown', response_json = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `, [JSON.stringify({ errorCode: error.code ?? "SUPPLIER_ERROR" }), supplierBookingId]);
      await run(`
        UPDATE bookings SET status = 'pending', supplier_status = 'unknown' WHERE id = ?
      `, [bookingInsert.lastID]);
      await run("UPDATE hotel_supplier_offers SET status = 'unknown' WHERE id = ?", [offerId]);
      throw Object.assign(
        supplierError("The supplier booking response was not conclusive. Do not retry; contact support for reconciliation.", 502),
        { bookingId: bookingInsert.lastID }
      );
    }

    const supplierReference = configuration.mode === "mock"
      ? supplierResult?.bookingReference
      : supplierResult?.booking?.reference;
    const rawSupplierStatus = String(
      configuration.mode === "mock"
        ? supplierResult?.status ?? ""
        : supplierResult?.booking?.status ?? ""
    ).toLowerCase();
    const actualAmount = configuration.mode === "mock"
      ? Number(currentOffer.price)
      : Number(supplierResult?.booking?.totalSellingRate);
    const actualCurrency = configuration.mode === "mock"
      ? currentOffer.currency
      : supplierResult?.booking?.currency;
    const hasConfirmedPrice = Number.isFinite(actualAmount) && actualAmount >= 0 &&
      typeof actualCurrency === "string" && actualCurrency.length > 0;
    const priceMismatch = configuration.mode !== "mock" &&
      (!hasConfirmedPrice || actualAmount !== Number(currentOffer.price) || actualCurrency !== currentOffer.currency);
    const supplierStatus = configuration.mode === "mock"
      ? "simulated"
      : rawSupplierStatus === "confirmed" && priceMismatch
        ? configuration.mode === "evaluation" ? "evaluation_price_mismatch" : "confirmed_price_mismatch"
        : configuration.mode === "evaluation" && rawSupplierStatus === "confirmed"
          ? "evaluation_confirmed"
          : rawSupplierStatus;
    const confirmed = Boolean(supplierReference) && rawSupplierStatus === "confirmed" &&
      (configuration.mode === "mock" || hasConfirmedPrice);

    if (!confirmed) {
      await run(`
        UPDATE hotel_supplier_bookings
        SET supplier_booking_ref = ?, status = 'unknown', response_json = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `, [supplierReference ?? null, JSON.stringify({ status: supplierStatus || "unknown" }), supplierBookingId]);
      await run("UPDATE bookings SET supplier_status = 'unknown' WHERE id = ?", [bookingInsert.lastID]);
      await run("UPDATE hotel_supplier_offers SET status = 'unknown' WHERE id = ?", [offerId]);
      throw Object.assign(
        supplierError("The supplier did not return a confirmed booking. Contact support before retrying.", 502),
        { bookingId: bookingInsert.lastID }
      );
    }

    const responseSnapshot = {
      status: supplierStatus,
      reference: supplierReference,
      amount: actualAmount,
      currency: actualCurrency,
    };
    try {
      await run(`
        UPDATE hotel_supplier_bookings
        SET supplier_booking_ref = ?, status = ?, total = ?, currency = ?,
            response_json = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `, [
        String(supplierReference), supplierStatus, actualAmount, actualCurrency,
        JSON.stringify(responseSnapshot), supplierBookingId,
      ]);
      await run(`
        UPDATE bookings SET status = 'confirmed', supplier_booking_ref = ?,
          supplier_status = ?, amount = ?, supplier_amount = ?, supplier_currency = ?,
          hotel_image = COALESCE(hotel_image, ?)
        WHERE id = ?
      `, [
        String(supplierReference), supplierStatus, actualAmount, actualAmount, actualCurrency,
        JSON.parse(currentOffer.content_json || "null")?.images?.[0] ?? null,
        bookingInsert.lastID,
      ]);
      await run("UPDATE hotel_supplier_offers SET status = 'booked' WHERE id = ?", [offerId]);
    } catch (persistenceError) {
      console.error("HOTEL SUPPLIER CONFIRMATION PERSISTENCE ERROR:", persistenceError);
      try {
        await run(`
          UPDATE hotel_supplier_bookings
          SET status = 'unknown', supplier_booking_ref = ?, response_json = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `, [
          String(supplierReference), JSON.stringify({ status: "confirmed", reference: String(supplierReference) }),
          supplierBookingId,
        ]);
        await run("UPDATE bookings SET status = 'pending', supplier_status = 'unknown' WHERE id = ?", [bookingInsert.lastID]);
        await run("UPDATE hotel_supplier_offers SET status = 'unknown' WHERE id = ?", [offerId]);
      } catch (recoveryError) {
        console.error("HOTEL SUPPLIER RECONCILIATION STATE ERROR:", recoveryError);
      }
      throw Object.assign(
        supplierError("The supplier confirmed the booking but TravelHub could not finish recording it. Do not retry; contact support for reconciliation.", 500),
        { bookingId: bookingInsert.lastID }
      );
    }
    return {
      bookingId: bookingInsert.lastID,
      supplier: "Hotelbeds",
      supplierMode: configuration.mode,
      status: "confirmed",
      supplierStatus,
      supplierReference: String(supplierReference),
      paymentType: currentOffer.payment_type,
      amount: actualAmount,
      currency: actualCurrency,
      priceMismatchNotice: priceMismatch
        ? "Hotelbeds confirmed a different total than the last verified rate. No TravelHub payment was taken; contact support to review the supplier confirmation before travel."
        : undefined,
      evaluationNotice: configuration.mode === "evaluation"
        ? "Hotelbeds evaluation only: this is not a real property reservation and no payment was collected."
        : undefined,
      mockNotice: configuration.mode === "mock"
        ? "Simulation only: no supplier was contacted and no reservation exists."
        : undefined,
    };
  }

  async function getUserBooking(userId, bookingId) {
    const record = await get(`
      SELECT sb.*, b.status AS dashboard_status, b.hotel_name, b.hotel_location,
             b.check_in, b.check_out, b.supplier_status
      FROM hotel_supplier_bookings sb
      JOIN bookings b ON b.id = sb.booking_id
      WHERE sb.booking_id = ? AND sb.user_id = ?
    `, [bookingId, userId]);
    if (!record) throw supplierError("Supplier booking was not found.", 404);
    let supplierDetails = null;
    if (configuration.enabled && record.supplier_booking_ref) {
      supplierDetails = await configuration.adapter.getBooking(record.supplier_booking_ref);
    }
    return {
      bookingId: record.booking_id,
      supplier: "Hotelbeds",
      supplierMode: record.mode,
      status: record.dashboard_status,
      supplierStatus: record.supplier_status,
      supplierReference: record.supplier_booking_ref,
      paymentType: record.payment_type,
      amount: record.total,
      currency: record.currency,
      hotelName: record.hotel_name,
      location: record.hotel_location,
      checkIn: record.check_in,
      checkOut: record.check_out,
      supplierDetails,
    };
  }

  async function cancel(userId, bookingId) {
    if (!configuration.enabled) throw supplierError("Hotel supplier is disabled.", 503);
    const record = await get(`
      SELECT sb.*, b.status AS dashboard_status, b.check_in
      FROM hotel_supplier_bookings sb
      JOIN bookings b ON b.id = sb.booking_id
      WHERE sb.booking_id = ? AND sb.user_id = ?
    `, [bookingId, userId]);
    if (!record) throw supplierError("Supplier booking was not found.", 404);
    if (record.dashboard_status !== "confirmed" || !record.supplier_booking_ref) {
      throw supplierError("Only confirmed supplier bookings can be cancelled.", 409);
    }
    if (record.check_in <= new Date().toISOString().slice(0, 10)) {
      throw supplierError("A stay that has started cannot be cancelled here.", 409);
    }
    const previousCancellation = await get(`
      SELECT status FROM hotel_supplier_cancellations
      WHERE supplier_booking_id = ? ORDER BY id DESC LIMIT 1
    `, [record.id]);
    if (previousCancellation) {
      throw supplierError("A supplier cancellation is already in progress or needs reconciliation. Contact support before retrying.", 409);
    }
    const cancellationInsert = await run(`
      INSERT INTO hotel_supplier_cancellations (supplier_booking_id, status)
      VALUES (?, 'processing')
    `, [record.id]);
    await run(`
      UPDATE bookings SET supplier_cancellation_status = 'processing'
      WHERE id = ?
    `, [bookingId]);
    let result;
    try {
      result = await configuration.adapter.cancelBooking(record.supplier_booking_ref);
    } catch (error) {
      await run(`
        UPDATE hotel_supplier_cancellations SET status = 'unknown', response_json = ?
        WHERE id = ?
      `, [JSON.stringify({ errorCode: error.code ?? "SUPPLIER_ERROR" }), cancellationInsert.lastID]);
      await run(`
        UPDATE bookings SET supplier_status = 'cancellation_unknown',
          supplier_cancellation_status = 'unknown' WHERE id = ?
      `, [bookingId]);
      throw supplierError("The supplier cancellation response was not conclusive. Do not retry; contact support for reconciliation.", 502);
    }
    const returnedStatus = String(
      result?.booking?.status ?? result?.status ?? ""
    ).toLowerCase();
    let cancelled = returnedStatus.includes("cancel");
    if (!cancelled) {
      const verified = await configuration.adapter.getBooking(record.supplier_booking_ref);
      cancelled = String(verified?.booking?.status ?? verified?.status ?? "")
        .toLowerCase().includes("cancel");
    }
    const status = cancelled ? "cancelled" : "cancellation_pending";
    const cancellationAmount = Number(
      result?.booking?.hotel?.cancellationAmount ??
      result?.hotel?.cancellationAmount ??
      result?.cancellationAmount
    );
    const cancellationReference = result?.booking?.cancellationReference ??
      result?.cancellationReference ?? null;
    const cancellationCurrency = result?.booking?.hotel?.currency ??
      result?.hotel?.currency ?? record.currency;
    const responseSnapshot = {
      status: returnedStatus || "unconfirmed",
      ...(cancellationReference ? { cancellationReference } : {}),
      ...(Number.isFinite(cancellationAmount) ? { cancellationAmount } : {}),
      currency: cancellationCurrency,
    };
    try {
      await run(`
        UPDATE hotel_supplier_cancellations SET status = ?, response_json = ? WHERE id = ?
      `, [status, JSON.stringify(responseSnapshot), cancellationInsert.lastID]);
      if (cancelled) {
        await run(`
          UPDATE hotel_supplier_bookings SET status = 'cancelled', response_json = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `, [JSON.stringify({ status: "cancelled" }), record.id]);
        await run(`
          UPDATE bookings SET status = 'cancelled', supplier_status = 'cancelled',
            supplier_cancellation_status = 'cancelled',
            supplier_cancellation_amount = ?, supplier_cancellation_currency = ?
          WHERE id = ?
        `, [
          Number.isFinite(cancellationAmount) ? cancellationAmount : null,
          cancellationCurrency, bookingId,
        ]);
      } else {
        await run(`
          UPDATE bookings SET supplier_status = 'cancellation_pending',
            supplier_cancellation_status = 'pending',
            supplier_cancellation_amount = ?, supplier_cancellation_currency = ?
          WHERE id = ?
        `, [
          Number.isFinite(cancellationAmount) ? cancellationAmount : null,
          cancellationCurrency, bookingId,
        ]);
      }
    } catch (persistenceError) {
      console.error("HOTEL SUPPLIER CANCELLATION PERSISTENCE ERROR:", persistenceError);
      try {
        await run(`
          UPDATE hotel_supplier_cancellations SET status = 'unknown', response_json = ?
          WHERE id = ?
        `, [JSON.stringify(responseSnapshot), cancellationInsert.lastID]);
        await run(`
          UPDATE bookings SET supplier_status = 'cancellation_unknown',
            supplier_cancellation_status = 'unknown' WHERE id = ?
        `, [bookingId]);
      } catch (recoveryError) {
        console.error("HOTEL SUPPLIER CANCELLATION RECONCILIATION ERROR:", recoveryError);
      }
      throw supplierError("The supplier cancellation may have completed but TravelHub could not finish recording it. Do not retry; contact support.", 500);
    }
    return {
      bookingId,
      status,
      refundStatus: "handled_by_supplier",
      ...(Number.isFinite(cancellationAmount) ? { cancellationAmount, cancellationCurrency } : {}),
      message: cancelled
        ? "The supplier confirmed cancellation. Any refund or fee is governed by the supplier rate policy and payment model."
        : "Cancellation was submitted but not yet confirmed. Contact support before taking further action.",
    };
  }

  return { initialize, getStatus, search, getOffer, getOfferDetails, recheckOffer, book, getUserBooking, cancel };
}

module.exports = {
  OFFER_TTL_MINUTES,
  createSupplierService,
  parseGuests,
  parseSearchCriteria,
  toOfferDto,
};
