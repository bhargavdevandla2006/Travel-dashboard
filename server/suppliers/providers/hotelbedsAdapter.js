const crypto = require("crypto");
const { createSupplierError } = require("../supplierInterface");

const API_BASES = {
  evaluation: {
    booking: "https://api.test.hotelbeds.com/hotel-api/1.0",
    content: "https://api.test.hotelbeds.com/hotel-content-api/1.0",
  },
  production: {
    booking: "https://api.hotelbeds.com/hotel-api/1.0",
    content: "https://api.hotelbeds.com/hotel-content-api/1.0",
  },
};

function asNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function getPrice(rate) {
  const sellingRate = asNumber(rate.sellingRate);
  if (sellingRate !== null) return sellingRate;
  return asNumber(rate.net);
}

function getCurrency(hotel, rate) {
  return rate.currency ?? rate.currencyCode ?? hotel.currency ?? null;
}

function normalizeRate(hotel, room, rate) {
  const amount = getPrice(rate);
  if (!rate.rateKey || amount === null || !getCurrency(hotel, rate)) return null;

  return {
    supplierHotelId: String(hotel.code),
    hotelName: hotel.name,
    destinationName: hotel.destinationName ?? "",
    zoneName: hotel.zoneName ?? "",
    latitude: asNumber(hotel.latitude),
    longitude: asNumber(hotel.longitude),
    roomId: String(room.code ?? room.name ?? ""),
    roomName: room.name ?? room.code ?? "Room",
    rateId: String(rate.rateKey),
    rateType: rate.rateType ?? "RECHECK",
    rateClass: rate.rateClass ?? "",
    paymentType: rate.paymentType ?? "",
    price: amount,
    priceSource: rate.sellingRate != null ? "sellingRate" : "net",
    currency: getCurrency(hotel, rate),
    priceBreakdown: {
      net: asNumber(rate.net),
      sellingRate: asNumber(rate.sellingRate),
      discount: asNumber(rate.discount),
      rateBreakDown: rate.rateBreakDown ?? null,
      dailyRates: rate.dailyRates ?? [],
      taxes: rate.taxes ?? null,
    },
    allotment: Math.max(0, Number(rate.allotment) || 0),
    taxes: rate.taxes ?? null,
    cancellationPolicies: Array.isArray(rate.cancellationPolicies)
      ? rate.cancellationPolicies
      : [],
    boardName: rate.boardName ?? "",
  };
}

function normalizeSearchResponse(data) {
  const hotels = Array.isArray(data?.hotels?.hotels)
    ? data.hotels.hotels
    : [];
  return hotels.flatMap(hotel =>
    (hotel.rooms ?? []).flatMap(room =>
      (room.rates ?? [])
        .map(rate => normalizeRate(hotel, room, rate))
        .filter(Boolean)
    )
  );
}

function normalizeContentHotel(hotel) {
  const contentText = value => {
    if (typeof value === "string") return value;
    if (!value || typeof value !== "object") return "";
    return value.content ?? value.description ?? "";
  };
  const address = contentText(hotel.address);
  const city = contentText(hotel.city);
  const country = contentText(hotel.country?.description);
  const images = (hotel.images ?? [])
    .filter(image => typeof image.path === "string" && image.path.length > 0)
    .sort((left, right) => (left.visualOrder ?? left.order ?? 0) - (right.visualOrder ?? right.order ?? 0))
    .map(image => `https://photos.hotelbeds.com/giata/${image.path}`);

  return {
    supplierHotelId: String(hotel.code),
    name: contentText(hotel.name),
    address: [address, city, country].filter(Boolean).join(", "),
    description: contentText(hotel.description),
    images,
    facilities: (hotel.facilities ?? [])
      .map(facility => facility.description?.content ?? facility.description ?? "")
      .filter(Boolean),
  };
}

function createHotelbedsAdapter({ apiKey, apiSecret, mode, fetchImpl = globalThis.fetch }) {
  if (!apiKey || !apiSecret) {
    throw new Error("Hotelbeds API credentials are required.");
  }
  const base = API_BASES[mode];
  if (!base) throw new Error("Hotelbeds mode must be evaluation or production.");

  async function request(baseUrl, pathname, options = {}, timeoutMs = 15000) {
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = crypto
      .createHash("sha256")
      .update(`${apiKey}${apiSecret}${timestamp}`)
      .digest("hex");
    let response;
    try {
      response = await fetchImpl(`${baseUrl}${pathname}`, {
        ...options,
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          Accept: "application/json",
          "Api-key": apiKey,
          "X-Signature": signature,
          ...(options.body ? { "Content-Type": "application/json" } : {}),
          ...options.headers,
        },
      });
    } catch (error) {
      throw createSupplierError(
        "Hotel supplier request could not be completed.",
        502,
        "SUPPLIER_UNAVAILABLE",
        error
      );
    }

    if (!response.ok) {
      const status = response.status === 429 ? 503 : 502;
      throw createSupplierError(
        `Hotel supplier request failed with status ${response.status}.`,
        status,
        "SUPPLIER_REQUEST_FAILED"
      );
    }
    try {
      return await response.json();
    } catch (error) {
      throw createSupplierError(
        "Hotel supplier returned an invalid response.",
        502,
        "SUPPLIER_INVALID_RESPONSE",
        error
      );
    }
  }

  async function searchHotels(criteria) {
    const data = await request(base.booking, "/hotels", {
      method: "POST",
      body: JSON.stringify({
        stay: { checkIn: criteria.checkIn, checkOut: criteria.checkOut },
        occupancies: [{
          rooms: criteria.rooms,
          adults: criteria.adults,
          children: criteria.children,
          ...(criteria.children > 0
            ? {
              paxes: criteria.childAges.map(age => ({ type: "CH", age })),
            }
            : {}),
        }],
        geolocation: {
          latitude: criteria.latitude,
          longitude: criteria.longitude,
          radius: criteria.radiusKm ?? 20,
          unit: "km",
        },
      }),
    });
    return normalizeSearchResponse(data);
  }

  async function getHotelDetails(hotelCode) {
    const data = await request(
      base.content,
      `/hotels/${encodeURIComponent(hotelCode)}/details?language=ENG`
    );
    const hotel = data.hotel ?? data.hotels?.[0];
    if (!hotel) throw createSupplierError("Supplier hotel details were not found.", 404, "HOTEL_NOT_FOUND");
    return normalizeContentHotel(hotel);
  }

  async function checkRate(rateKey) {
    const data = await request(base.booking, "/checkrates", {
      method: "POST",
      body: JSON.stringify({ rooms: [{ rateKey }] }),
    });
    const hotel = data.hotel ?? data.hotels?.hotels?.[0];
    const rates = hotel?.rooms?.flatMap(room => room.rates ?? []) ?? [];
    const rate = rates.find(candidate => candidate.rateKey === rateKey) ??
      (rates.length === 1 ? rates[0] : null);
    if (!rate) {
      throw createSupplierError("The selected rate is no longer available.", 409, "RATE_UNAVAILABLE");
    }
    const room = (hotel.rooms ?? []).find(candidate =>
      (candidate.rates ?? []).some(item => item.rateKey === rate.rateKey)
    );
    const normalized = normalizeRate(hotel, room ?? {}, rate);
    if (!normalized) {
      throw createSupplierError("Supplier returned an incomplete rate.", 502, "SUPPLIER_INVALID_RATE");
    }
    return normalized;
  }

  async function createBooking(payload) {
    return request(base.booking, "/bookings", {
      method: "POST",
      body: JSON.stringify(payload),
    }, 65000);
  }

  async function getBooking(reference) {
    return request(base.booking, `/bookings/${encodeURIComponent(reference)}`);
  }

  async function cancelBooking(reference) {
    return request(base.booking, `/bookings/${encodeURIComponent(reference)}?cancellationFlag=CANCELLATION`, {
      method: "DELETE",
    }, 65000);
  }

  return { searchHotels, getHotelDetails, checkRate, createBooking, getBooking, cancelBooking };
}

module.exports = { createHotelbedsAdapter, normalizeContentHotel, normalizeSearchResponse };
