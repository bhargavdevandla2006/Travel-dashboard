const { assertSupplierAdapter } = require("./supplierInterface");
const { createHotelbedsAdapter } = require("./providers/hotelbedsAdapter");

function createMockAdapter() {
  const rate = {
    supplierHotelId: "MOCK-HOTEL-1",
    hotelName: "SIMULATED HOTEL — NOT REAL INVENTORY",
    destinationName: "Mock destination",
    zoneName: "Mock area",
    latitude: 0,
    longitude: 0,
    roomId: "MOCK-ROOM-1",
    roomName: "Simulated room",
    rateId: "mock-rate-1",
    rateType: "BOOKABLE",
    rateClass: "REFUNDABLE",
    paymentType: "AT_HOTEL",
    price: 1,
    priceSource: "simulation",
    currency: "USD",
    allotment: 1,
    taxes: null,
    cancellationPolicies: [],
    boardName: "",
  };

  return {
    searchHotels: async () => [{ ...rate }],
    getHotelDetails: async hotelCode => ({
      supplierHotelId: String(hotelCode),
      name: rate.hotelName,
      address: "Simulation only",
      description: "This mock property is not real inventory.",
      images: [],
      facilities: [],
    }),
    checkRate: async () => ({ ...rate }),
    createBooking: async payload => ({
      mock: true,
      bookingReference: payload.clientReference,
      status: "CONFIRMED",
    }),
    getBooking: async reference => ({ mock: true, bookingReference: reference, status: "CONFIRMED" }),
    cancelBooking: async reference => ({ mock: true, bookingReference: reference, status: "CANCELLED" }),
  };
}

function createSupplierConfiguration(env = process.env) {
  const mode = env.HOTEL_SUPPLIER_MODE ?? "disabled";
  if (!["disabled", "mock", "evaluation", "production"].includes(mode)) {
    throw new Error("HOTEL_SUPPLIER_MODE must be disabled, mock, evaluation, or production.");
  }
  if (mode === "disabled") return { enabled: false, mode, adapter: null };
  if (mode === "mock") {
    if (env.NODE_ENV === "production") {
      throw new Error("Mock hotel supplier mode is not permitted in production.");
    }
    return { enabled: true, mode, adapter: assertSupplierAdapter(createMockAdapter()) };
  }
  const apiKey = env.HOTELBEDS_API_KEY;
  const apiSecret = env.HOTELBEDS_API_SECRET;
  if (!apiKey || !apiSecret) {
    return {
      enabled: false,
      mode: "disabled",
      requestedMode: mode,
      reason: "Hotelbeds credentials are not configured.",
      adapter: null,
    };
  }
  return {
    enabled: true,
    mode,
    adapter: assertSupplierAdapter(createHotelbedsAdapter({ apiKey, apiSecret, mode })),
  };
}

module.exports = { createMockAdapter, createSupplierConfiguration };
