import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  createHotelOrder,
  createHotelReservation,
  getHotelRoomAvailability,
  getProfile,
  getRazorpayKey,
  reportFailedHotelPayment,
  releaseHotelReservation,
  verifyHotelPayment,
} from "../services/api";

export default function Booking() {
  const { state } = useLocation();
  const navigate = useNavigate();
  const [user, setUser] = useState(null);
  const [checkIn, setCheckIn] = useState("");
  const [checkOut, setCheckOut] = useState("");
  const [rooms, setRooms] = useState(1);
  const [availabilityState, setAvailabilityState] = useState({
    roomKey: "",
    availableRooms: null,
    error: "",
  });
  const [loading, setLoading] = useState(false);
  const roomKey = state?.room_type_id && checkIn && checkOut && checkIn < checkOut
    ? `${state.room_type_id}:${checkIn}:${checkOut}`
    : "";
  const availableRooms = availabilityState.roomKey === roomKey
    ? availabilityState.availableRooms
    : null;
  const availabilityError = availabilityState.roomKey === roomKey
    ? availabilityState.error
    : "";

  useEffect(() => {
    getProfile().then(setUser).catch((error) => {
      console.error("Failed to load profile:", error);
    });
  }, []);

  useEffect(() => {
    let active = true;
    if (!roomKey) return undefined;

    getHotelRoomAvailability(state.room_type_id, checkIn, checkOut)
      .then(({ availability }) => {
        if (active) {
          setAvailabilityState({
            roomKey,
            availableRooms: availability.available_rooms,
            error: "",
          });
        }
      })
      .catch((error) => {
        if (active) {
          setAvailabilityState({ roomKey, availableRooms: null, error: error.message });
        }
      });

    return () => {
      active = false;
    };
  }, [roomKey, state?.room_type_id, checkIn, checkOut]);

  if (!state) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 p-5">
        <div className="rounded-3xl bg-white p-10 text-center shadow-xl">
          <h1 className="text-3xl font-bold text-slate-900">No Hotel Selected</h1>
          <button
            type="button"
            onClick={() => navigate("/hotels")}
            className="mt-6 rounded-full bg-slate-900 px-5 py-3 font-bold text-white"
          >
            Back to stays
          </button>
        </div>
      </main>
    );
  }

  const nights = checkIn && checkOut && checkIn < checkOut
    ? Math.round((new Date(`${checkOut}T00:00:00Z`) - new Date(`${checkIn}T00:00:00Z`)) / 86400000)
    : 0;
  const pricePerNight = Number(state.price_paise || 0) / 100;
  const total = pricePerNight * nights * rooms;
  const today = new Date();
  const minDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const hotelName = state.name || "Hotel";
  const hotelLocation = state.vicinity || state.location || "Location unavailable";

  async function handlePayment() {
    let reservationId = null;
    try {
      if (!state.room_type_id) {
        throw new Error("This listing has no TravelHub room inventory and cannot be booked here.");
      }
      if (!user) throw new Error("Please log in before booking.");
      if (!user.email) throw new Error("Add an email address to your profile before booking.");
      if (!nights || nights < 1) throw new Error("Choose valid check-in and check-out dates.");
      setLoading(true);

      const razorpayKey = await getRazorpayKey();
      if (!razorpayKey?.key) throw new Error("Razorpay is not configured.");
      if (!window.Razorpay) throw new Error("Razorpay checkout did not load. Refresh and try again.");

      const hold = await createHotelReservation({
        roomTypeId: state.room_type_id,
        checkIn,
        checkOut,
        rooms,
      });
      reservationId = hold.reservation.id;
      const orderResult = await createHotelOrder(reservationId);
      if (!orderResult?.order?.id) throw new Error("Razorpay could not create a payment order.");
      const order = orderResult.order;

      const checkout = new window.Razorpay({
        key: razorpayKey.key,
        amount: order.amount,
        currency: order.currency || "INR",
        name: "TravelHub",
        description: `Hotel booking - ${hotelName}`,
        order_id: order.id,
        prefill: {
          name: user.name || user.username || "",
          email: user.email,
          contact: user.phone || user.contact || "",
        },
        theme: { color: "#f97316" },
        handler: async (response) => {
          try {
            const result = await verifyHotelPayment(reservationId, {
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
            });
            if (!result?.success || !result.booking) {
              throw new Error(result?.message || "The server did not confirm the booking.");
            }
            alert("Razorpay verified your payment and your hotel booking is confirmed.");
            navigate("/mailbox");
          } catch (error) {
            console.error("Hotel payment verification failed:", error);
            alert(`Payment was submitted, but the server could not confirm the booking. Check your mailbox or contact support before trying again.\n\n${error.message}`);
          } finally {
            setLoading(false);
          }
        },
        modal: {
          ondismiss: async () => {
            try {
              await releaseHotelReservation(reservationId);
            } catch (error) {
              console.error("Room hold release failed:", error);
            }
            setLoading(false);
          },
        },
      });
      checkout.on("payment.failed", async (response) => {
        try {
          await reportFailedHotelPayment(
            reservationId,
            response?.error?.metadata?.payment_id
          );
        } catch (error) {
          console.error("Failed payment verification failed:", error);
        }
        alert(response?.error?.description || "Payment failed. Room availability will be released once the failed payment is verified or the hold expires.");
        setLoading(false);
      });
      checkout.open();
    } catch (error) {
      if (reservationId) {
        try {
          await releaseHotelReservation(reservationId);
        } catch (releaseError) {
          console.error("Room hold release failed:", releaseError);
        }
      }
      console.error("Hotel checkout failed:", error);
      alert(error.message || "Unable to start hotel checkout.");
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-gray-100 px-5 py-10">
      <section className="mx-auto max-w-3xl rounded-2xl bg-white p-6 shadow-lg md:p-8">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <button type="button" onClick={() => navigate("/hotels")} className="rounded-full border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700">
            Back to stays
          </button>
          <button type="button" onClick={() => navigate("/")} className="rounded-full bg-slate-900 px-4 py-2 text-sm font-bold text-white">
            Travel dashboard
          </button>
        </div>
        <p className="text-xs font-black uppercase tracking-widest text-emerald-700">Internal room inventory</p>
        <h1 className="mt-2 text-3xl font-bold text-slate-900">Booking confirmation</h1>
        <div className="mt-6 rounded-2xl bg-slate-50 p-5">
          <h2 className="text-2xl font-semibold text-slate-900">{hotelName}</h2>
          <p className="mt-1 text-slate-500">{hotelLocation}</p>
          <p className="mt-4 text-xl font-bold text-orange-600">
            {pricePerNight ? `₹${pricePerNight.toLocaleString("en-IN")} / night` : "Price not configured"}
          </p>
          <p className="mt-1 text-sm text-slate-500">{state.room_type_name || "Room"}</p>
        </div>

        <div className="mt-7 grid gap-5 sm:grid-cols-2">
          <label className="block text-sm font-semibold text-slate-700">
            Check-in
            <input type="date" min={minDate} value={checkIn} onChange={(event) => {
              setCheckIn(event.target.value);
              if (checkOut && event.target.value >= checkOut) setCheckOut("");
            }} className="mt-2 w-full rounded-lg border p-3" />
          </label>
          <label className="block text-sm font-semibold text-slate-700">
            Check-out
            <input type="date" min={checkIn || minDate} value={checkOut} onChange={(event) => setCheckOut(event.target.value)} className="mt-2 w-full rounded-lg border p-3" />
          </label>
        </div>

        <label className="mt-5 block text-sm font-semibold text-slate-700">
          Rooms
          <input type="number" min="1" max={availableRooms ?? state.total_rooms} value={rooms} onChange={(event) => {
            const value = Number(event.target.value);
            setRooms(Number.isInteger(value) && value > 0 ? value : 1);
          }} className="mt-2 w-full rounded-lg border p-3" />
        </label>
        <p className={`mt-2 text-sm ${availabilityError ? "text-red-600" : "text-slate-600"}`}>
          {availabilityError || (availableRooms === null
            ? "Choose dates to check availability."
            : `${availableRooms} room${availableRooms === 1 ? "" : "s"} available for these dates.`)}
        </p>

        {user && (
          <div className="mt-6 rounded-lg bg-gray-50 p-4">
            <h3 className="mb-2 font-semibold">Customer details</h3>
            <p><strong>Name:</strong> {user.name || user.username || "Customer"}</p>
            <p><strong>Email:</strong> {user.email || "N/A"}</p>
          </div>
        )}

        <div className="mt-6 flex justify-between rounded-xl bg-slate-50 p-4 font-bold text-slate-800">
          <span>Total for {nights} night{nights === 1 ? "" : "s"} · {rooms} room{rooms === 1 ? "" : "s"}</span>
          <span>{nights ? `₹${total.toLocaleString("en-IN")}` : "--"}</span>
        </div>
        <button
          onClick={handlePayment}
          disabled={loading || nights < 1 || availableRooms === null || availableRooms < rooms}
          className="mt-6 w-full rounded-xl bg-orange-500 py-4 text-lg font-semibold text-white transition hover:bg-orange-600 disabled:cursor-not-allowed disabled:bg-gray-400"
        >
          {loading ? "Processing..." : `Pay ₹${total.toLocaleString("en-IN")} securely`}
        </button>
        <p className="mt-3 text-center text-xs text-slate-500">A 15-minute room hold is created before Razorpay checkout.</p>
      </section>
    </main>
  );
}
