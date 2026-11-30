function createSupplierError(message, status = 502, code = "SUPPLIER_ERROR", cause) {
  return Object.assign(new Error(message, { cause }), { status, code });
}

function assertSupplierAdapter(adapter) {
  const operations = [
    "searchHotels",
    "getHotelDetails",
    "checkRate",
    "createBooking",
    "getBooking",
    "cancelBooking",
  ];
  const missing = operations.filter(operation => typeof adapter?.[operation] !== "function");
  if (missing.length) {
    throw new TypeError(`Supplier adapter is missing operations: ${missing.join(", ")}`);
  }
  return adapter;
}

module.exports = { assertSupplierAdapter, createSupplierError };
