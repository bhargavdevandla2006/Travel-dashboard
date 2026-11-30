export const apiUrl = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "/api" : "https://travel-dashboard-backend-8tds.onrender.com");

function buildUrl(path) {
  if (!path) return apiUrl;
  if (/^https?:\/\//i.test(path)) return path;
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${apiUrl}${normalizedPath}`;
}

function getConnectionErrorMessage(error) {
  const message = error && error.message ? error.message : "";
  const normalizedMessage = message.toLowerCase();

  if (normalizedMessage.includes("failed to fetch") || normalizedMessage.includes("unexpected end of json input") || normalizedMessage.includes("invalid json response")) {
    return "Unable to connect to the server. Please make sure the backend is running and try again.";
  }

  return message || "Request failed";
}

export async function getRazorpayKey() {
  return request("/razorpay-key");
}

export function createLocalNotification({ type, title, message }) {
  try {
    const notifications = JSON.parse(localStorage.getItem("travelhub-local-notifications") || "[]");
    notifications.unshift({
      id: `${type}-${Date.now()}`,
      type,
      title,
      message,
      is_read: 0,
      created_at: new Date().toISOString(),
    });
    localStorage.setItem("travelhub-local-notifications", JSON.stringify(notifications.slice(0, 30)));
    window.dispatchEvent(new Event("travelhub-notification"));
  } catch (error) {
    console.error("Local notification error:", error);
  }
}

async function parseJsonResponse(response) {
  const text = await response.text();
  if (!text) return null;

  try {
    return JSON.parse(text);
  } catch (error) {
    if (response.ok) {
      throw new Error(`Invalid JSON response from ${response.url}: ${text}`, {
        cause: error,
      });
    }

    return {
      message: `Request failed: ${response.status} ${response.statusText}`,
      rawResponse: text,
    };
  }
}

async function request(path, options = {}) {
  const url = buildUrl(path);

  try {
    const response = await fetch(url, options);
    const data = await parseJsonResponse(response);

    if (!response.ok) {
      if (data && data.message) {
        throw new Error(data.message);
      }
      throw new Error(`Request failed: ${response.status} ${response.statusText}`);
    }

    return data;
  } catch (error) {
    throw new Error(getConnectionErrorMessage(error), { cause: error });
  }
}

async function supplierRequest(path, options = {}) {
  const response = await fetch(buildUrl(path), {
    ...options,
    credentials: "include",
  });
  const data = await parseJsonResponse(response);
  if (!response.ok) {
    const error = new Error(data?.message || `Request failed: ${response.status} ${response.statusText}`);
    error.status = response.status;
    error.response = data;
    throw error;
  }
  return data;
}

export async function loginUser(data) {
  try {
    const response = await fetch(buildUrl("/login"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      credentials: "include",
      body: JSON.stringify(data)
    });

    const text = await response.text();
    let result = null;

    if (text) {
      try {
        result = JSON.parse(text);
      } catch (error) {
        if (!response.ok) {
          throw new Error(`Request failed: ${response.status} ${response.statusText}`, {
            cause: error,
          });
        }
        throw new Error("Server returned an invalid response.", { cause: error });
      }
    }

    if (!response.ok) {
      throw new Error(result?.message || `Request failed: ${response.status} ${response.statusText}`);
    }

    return result;
  } catch (error) {
    throw new Error(getConnectionErrorMessage(error), { cause: error });
  }
}

export const sendOtp = async (data) => {
  return request("/send-otp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    credentials: "include",
    body: JSON.stringify(data),
  });
};

export const verifyOtp = async (data) => {
  return request("/verify-otp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    credentials: "include",
    body: JSON.stringify(data),
  });
};

export const sendLoginOtp = async (data) => {
  return request("/send-login-otp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    credentials: "include",
    body: JSON.stringify(data),
  });
};

export const verifyOtpLogin = async (data) => {
  return request("/login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    credentials: "include",
    body: JSON.stringify(data),
  });
};

export const registerUser = async (userData) => {
  return request("/register", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    credentials: "include",
    body: JSON.stringify(userData),
  });
};

export const faceLogin = async (data) => {
  return request("/face-login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    credentials: "include",
    body: JSON.stringify(data),
  });
};

export const getProfile = async () => {
  return request("/profile", {
    credentials: "include",
  });
};

export const updateProfile = async (profileData) => {
  return request("/profile", {
    method: "PUT",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(profileData),
  });
};

export const logoutUser = async () => {
  return request("/logout", {
    method: "POST",
    credentials: "include",
  });
};

export const getTrips = async () => {
  return request("/trips", {
    credentials: "include",
  });
};

export const createTrip = async (tripData) => {
  return request("/trips", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    credentials: "include",
    body: JSON.stringify(tripData),
  });
};

export const updateTripSchedule = async (tripId, schedule) => {
  return request(`/trips/${tripId}/schedule`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
    },
    credentials: "include",
    body: JSON.stringify(schedule),
  });
};

export const getDestinations = async () => {
  return request("/destinations");
};

export const getDestinationById = async (id) => {
  return request(`/destinations/${id}`);
};

export const createOrder = async (amount) => {

  console.log("💰 Creating order with amount:", amount);

  const result = await request("/create-order", {
    method: "POST",

    headers: {
      "Content-Type": "application/json",
    },

    credentials: "include",

    body: JSON.stringify({ amount }),
  });

  console.log("✅ Create order result:", result);

  return result;
};

export async function verifyPayment(paymentData) {
    return request("/verify-payment", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
        },
        credentials: "include",
        body: JSON.stringify(paymentData),
    });
}

export const getHotelInventory = async () => {
  return request("/hotel-inventory");
};

export const getHotelSupplierStatus = async () => supplierRequest("/hotel-suppliers/status");

export const searchHotelSupplier = async (criteria) => supplierRequest("/hotel-suppliers/search", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(criteria),
});

export const getHotelSupplierOffer = async (offerId) =>
  supplierRequest(`/hotel-suppliers/offers/${encodeURIComponent(offerId)}`);

export const recheckHotelSupplierOffer = async (offerId) => supplierRequest(
  `/hotel-suppliers/offers/${encodeURIComponent(offerId)}/recheck`,
  { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }
);

export const bookHotelSupplierOffer = async (offerId, data) => supplierRequest(
  `/hotel-suppliers/offers/${encodeURIComponent(offerId)}/book`,
  { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }
);

export const getHotelSupplierBooking = async (bookingId) =>
  supplierRequest(`/hotel-suppliers/bookings/${encodeURIComponent(bookingId)}`);

export const getHotelRoomAvailability = async (roomTypeId, checkIn, checkOut) => {
  const query = new URLSearchParams({ checkIn, checkOut });
  return request(`/hotel-inventory/rooms/${roomTypeId}/availability?${query}`);
};

export const createHotelReservation = async ({ roomTypeId, checkIn, checkOut, rooms }) => {
  return request("/hotel-reservations", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ roomTypeId, checkIn, checkOut, rooms }),
  });
};

export const createHotelOrder = async (reservationId) => {
  return request(`/hotel-reservations/${reservationId}/order`, {
    method: "POST",
    credentials: "include",
  });
};

export const verifyHotelPayment = async (reservationId, paymentData) => {
  return request(`/hotel-reservations/${reservationId}/verify-payment`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(paymentData),
  });
};

export const releaseHotelReservation = async (reservationId) => {
  return request(`/hotel-reservations/${reservationId}/release`, {
    method: "POST",
    credentials: "include",
  });
};

export const reportFailedHotelPayment = async (reservationId, paymentId) => {
  return request(`/hotel-reservations/${reservationId}/payment-failed`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ paymentId }),
  });
};

export const cancelHotelBooking = async (bookingId, reason = "") => {
  return request(`/bookings/${bookingId}/cancel`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reason }),
  });
};

export const getBookingHistory = async (filters = {}) => {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== null && value !== "") {
      query.set(key, String(value));
    }
  }
  return request(`/mailbox/bookings?${query.toString()}`, { credentials: "include" });
};

export const getAdminHotelInventory = async () => {
  return request("/admin/hotel-inventory", { credentials: "include" });
};

export const updateAdminHotelRoomType = async (roomTypeId, data) => {
  return request(`/admin/hotel-inventory/room-types/${roomTypeId}`, {
    method: "PUT",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
};

export default apiUrl;
