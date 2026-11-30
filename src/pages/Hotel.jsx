import { useCallback, useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import {
  bookHotelSupplierOffer,
  getHotelInventory,
  getHotelSupplierOffer,
  getHotelSupplierStatus,
  searchHotelSupplier,
} from "../services/api";
import { getNearbyPlaces } from "../services/places";
import { useMap } from "../context/MapContext";

async function geocodeLocation(name) {
  try {
    const response = await fetch(
      `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(name)}&format=json&limit=1`
    );
    if (!response.ok) return null;
    const results = await response.json();
    if (results.length === 0) return null;
    return {
      lat: parseFloat(results[0].lat),
      lng: parseFloat(results[0].lon),
    };
  } catch (error) {
    console.error("Hotel destination lookup failed:", error);
    return null;
  }
}

function dateOffset(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function formatSupplierPrice(amount, currency) {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}


export default function Hotels() {
  const navigate = useNavigate();
  const [hotels, setHotels] = useState([]);
  const [bookableHotels, setBookableHotels] = useState([]);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [supplierStatus, setSupplierStatus] = useState(null);
  const [supplierSearch, setSupplierSearch] = useState({
    destination: "",
    checkIn: dateOffset(1),
    checkOut: dateOffset(2),
    adults: 2,
    children: 0,
    childAges: [],
    rooms: 1,
  });
  const [childAgesInput, setChildAgesInput] = useState("");
  const [supplierOffers, setSupplierOffers] = useState([]);
  const [supplierLoading, setSupplierLoading] = useState(false);
  const [supplierError, setSupplierError] = useState("");
  const [supplierNotice, setSupplierNotice] = useState("");
  const [selectedSupplierOfferId, setSelectedSupplierOfferId] = useState("");
  const [supplierGuests, setSupplierGuests] = useState({});
  const [pendingPriceApprovalId, setPendingPriceApprovalId] = useState("");
  const [supplierBookingId, setSupplierBookingId] = useState("");
  const { location: routeLocation } = useParams();
  const { location: mapLocation } = useMap();

  useEffect(() => {
    let active = true;
    getHotelInventory()
      .then(({ hotels: inventory }) => {
        if (active) setBookableHotels(inventory || []);
      })
      .catch((inventoryError) => {
        console.error("Internal hotel inventory load failed:", inventoryError);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    getHotelSupplierStatus()
      .then((status) => {
        if (active) setSupplierStatus(status);
      })
      .catch((statusError) => {
        console.error("Hotel supplier status load failed:", statusError);
        if (active) setSupplierError("Unable to check external hotel supplier availability.");
      });
    return () => {
      active = false;
    };
  }, []);

  const loadHotels = useCallback(async (isActive) => {
    setError(null);
    setLoading(true);
    let coords = mapLocation;
    if (routeLocation) {
      coords = await geocodeLocation(routeLocation);
      if (!coords) {
        if (isActive()) {
          setError("Unable to find location for hotels.");
          setHotels([]);
          setLoading(false);
        }
        return;
      }
    }

    try {
      const data = await getNearbyPlaces("lodging", coords);
      if (isActive()) setHotels(data || []);
    } catch (loadError) {
      console.error("Hotel load error:", loadError);
      if (isActive()) {
        setError("Unable to load hotels.");
        setHotels([]);
      }
    } finally {
      if (isActive()) setLoading(false);
    }
  }, [routeLocation, mapLocation]);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => void loadHotels(() => active), 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [loadHotels]);

  const displayLocation = routeLocation ? decodeURIComponent(routeLocation) : mapLocation?.name;

  async function searchExternalHotels(event) {
    event.preventDefault();
    setSupplierError("");
    setSupplierNotice("");
    setSupplierBookingId("");
    setSupplierLoading(true);
    try {
      const location = await geocodeLocation(supplierSearch.destination);
      if (!location) {
        throw new Error("Unable to find that destination. Check the spelling and try again.");
      }
      const childAges = childAgesInput.trim()
        ? childAgesInput.split(",").map(age => age.trim()).filter(Boolean).map(Number)
        : [];
      const result = await searchHotelSupplier({ ...supplierSearch, childAges, ...location });
      setSupplierOffers(result.offers || []);
      if (!result.offers?.length) setSupplierNotice("No supplier rooms were returned for those dates and guests.");
    } catch (searchError) {
      console.error("External hotel search failed:", searchError);
      setSupplierOffers([]);
      setSupplierError(searchError.message || "Unable to search external hotel inventory.");
    } finally {
      setSupplierLoading(false);
    }
  }

  async function loadSupplierHotelDetails(offerId) {
    setSupplierError("");
    try {
      const result = await getHotelSupplierOffer(offerId);
      setSupplierOffers((current) => current.map((offer) =>
        offer.id === offerId ? { ...offer, ...result.offer } : offer
      ));
    } catch (detailsError) {
      setSupplierError(detailsError.message || "Unable to load supplier hotel details.");
    }
  }

  async function submitSupplierBooking(offer) {
    setSupplierError("");
    setSupplierNotice("");
    setSupplierBookingId("");
    try {
      const guests = supplierGuests[offer.id] || [];
      const result = await bookHotelSupplierOffer(offer.id, { guests, acceptPrice: true });
      setSupplierBookingId(String(result.booking.bookingId));
      setSelectedSupplierOfferId("");
      setPendingPriceApprovalId("");
      setSupplierNotice([
        result.booking.evaluationNotice,
        result.booking.mockNotice,
        result.booking.priceMismatchNotice,
        `TravelHub booking ID: ${result.booking.bookingId}.`,
      ].filter(Boolean).join(" "));
    } catch (bookingError) {
      const updatedOffer = bookingError.response?.offer;
      if (bookingError.response?.bookingId) {
        setSupplierBookingId(String(bookingError.response.bookingId));
        setSelectedSupplierOfferId("");
        setSupplierNotice(`Supplier booking outcome is unknown. Do not retry; contact support with TravelHub booking ID ${bookingError.response.bookingId}.`);
      }
      if (bookingError.response?.priceChanged && updatedOffer) {
        setSupplierOffers((current) => current.map((item) =>
          item.id === offer.id ? { ...item, ...updatedOffer } : item
        ));
        setPendingPriceApprovalId(offer.id);
        setSupplierNotice("The supplier price or booking terms changed. Review the updated offer and explicitly accept it before booking.");
      }
      setSupplierError(bookingError.message || "Supplier booking could not be completed.");
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 p-5 md:p-10">
      <h2>Near Me Hotels{displayLocation ? ` for ${displayLocation}` : ""}</h2>
      <section className="my-8 rounded-3xl border border-emerald-100 bg-white p-6 shadow-lg">
        <p className="text-xs font-black uppercase tracking-widest text-emerald-700">TravelHub inventory</p>
        <h2 className="mt-2 text-2xl font-black text-slate-900">Stays you can book here</h2>
        <p className="mt-2 text-sm text-slate-600">Google Places results below are discovery-only and are not connected to room availability.</p>
        {bookableHotels.length ? (
          <div className="mt-5 grid gap-4 md:grid-cols-2">
            {bookableHotels.map((hotel) => (
              <article key={hotel.room_type_id} className="rounded-2xl border border-slate-100 p-5">
                <h3 className="text-lg font-bold text-slate-900">{hotel.hotel_name}</h3>
                <p className="text-sm text-slate-500">{hotel.location}</p>
                <p className="mt-3 text-sm font-semibold">{hotel.room_type_name} · ₹{(hotel.price_paise / 100).toLocaleString("en-IN")} / night</p>
                <button
                  type="button"
                  onClick={() => navigate("/booking", { state: {
                    name: hotel.hotel_name,
                    vicinity: hotel.location,
                    image: hotel.image,
                    room_type_id: hotel.room_type_id,
                    room_type_name: hotel.room_type_name,
                    price_paise: hotel.price_paise,
                    total_rooms: hotel.total_rooms,
                  } })}
                  className="mt-4 rounded-xl bg-emerald-700 px-5 py-3 font-bold text-white"
                >
                  Choose dates and book
                </button>
              </article>
            ))}
          </div>
        ) : (
          <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">
            No TravelHub rooms are bookable yet. The inventory administrator must configure verified room counts and nightly prices.
            {" "}
            <button type="button" className="font-bold text-emerald-700 underline" onClick={() => navigate("/admin/hotel-inventory")}>
              Inventory setup
            </button>
          </p>
        )}
      </section>
      <section className="my-8 rounded-3xl border border-sky-200 bg-gradient-to-br from-sky-50 via-white to-indigo-50 p-6 shadow-lg">
        <p className="text-xs font-black uppercase tracking-widest text-sky-800">External supplier inventory</p>
        <h2 className="mt-2 text-2xl font-black text-slate-900">Search Hotelbeds rooms</h2>
        <p className="mt-2 text-sm text-slate-600">
          External supplier rates are separate from TravelHub inventory. Google Places below remains discovery-only.
        </p>
        {supplierStatus?.mode === "evaluation" && (
          <p className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm font-semibold text-amber-900">
            Hotelbeds evaluation mode: supplier test bookings are not real property reservations and do not charge a payment method.
          </p>
        )}
        {supplierStatus?.mode === "mock" && (
          <p className="mt-4 rounded-xl border border-amber-400 bg-amber-100 p-3 text-sm font-black text-amber-950">
            SIMULATION ONLY: displayed hotel/rate data is fabricated test data. No supplier is contacted and no reservation exists.
          </p>
        )}
        {supplierStatus?.mode === "production" && (
          <p className="mt-4 rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-sm font-semibold text-emerald-900">
            Live Hotelbeds inventory. Booking is only available for rates payable directly at the property.
          </p>
        )}
        {supplierStatus && !supplierStatus.enabled && (
          <p className="mt-4 rounded-xl border border-slate-200 bg-slate-100 p-3 text-sm text-slate-700">
            External hotel search is disabled until Hotelbeds credentials and an evaluation or production mode are configured.
          </p>
        )}
        <form onSubmit={searchExternalHotels} className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <label className="text-sm font-semibold text-slate-700 lg:col-span-2">
            Destination
            <input required maxLength={120} value={supplierSearch.destination}
              onChange={(event) => setSupplierSearch({ ...supplierSearch, destination: event.target.value })}
              placeholder="City or area" className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2" />
          </label>
          <label className="text-sm font-semibold text-slate-700">
            Check-in
            <input required type="date" min={dateOffset(1)} value={supplierSearch.checkIn}
              onChange={(event) => setSupplierSearch({ ...supplierSearch, checkIn: event.target.value })}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2" />
          </label>
          <label className="text-sm font-semibold text-slate-700">
            Check-out
            <input required type="date" min={supplierSearch.checkIn} value={supplierSearch.checkOut}
              onChange={(event) => setSupplierSearch({ ...supplierSearch, checkOut: event.target.value })}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2" />
          </label>
          <label className="text-sm font-semibold text-slate-700">
            Adults / room
            <input required type="number" min="1" max="8" value={supplierSearch.adults}
              onChange={(event) => setSupplierSearch({ ...supplierSearch, adults: Number(event.target.value) })}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2" />
          </label>
          <label className="text-sm font-semibold text-slate-700">
            Children / room
            <input required type="number" min="0" max="4" value={supplierSearch.children}
              onChange={(event) => {
                const children = Number(event.target.value);
                setSupplierSearch({
                  ...supplierSearch,
                  children,
                  childAges: Array.from({ length: children }, (_, index) => supplierSearch.childAges[index] ?? 0),
                });
                setChildAgesInput(Array.from({ length: children }, (_, index) => supplierSearch.childAges[index] ?? 0).join(", "));
              }}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2" />
          </label>
          <label className="text-sm font-semibold text-slate-700">
            Children ages
            <input type="text" inputMode="numeric"
              value={childAgesInput}
              onChange={(event) => setChildAgesInput(event.target.value)}
              placeholder="Ages per room, comma-separated (0-17)"
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2" />
          </label>
          <label className="text-sm font-semibold text-slate-700">
            Rooms
            <input required type="number" min="1" max="5" value={supplierSearch.rooms}
              onChange={(event) => setSupplierSearch({ ...supplierSearch, rooms: Number(event.target.value) })}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2" />
          </label>
          <button type="submit" disabled={!supplierStatus?.enabled || supplierLoading}
            className="rounded-xl bg-sky-800 px-5 py-3 font-bold text-white disabled:cursor-not-allowed disabled:bg-slate-400 sm:col-span-2 lg:col-span-6">
            {supplierLoading ? "Searching supplier inventory..." : "Search external rooms"}
          </button>
        </form>
        {supplierError && <p role="alert" className="mt-4 rounded-xl bg-rose-50 p-3 text-sm font-semibold text-rose-800">{supplierError}</p>}
        {supplierNotice && <p role="status" className="mt-4 rounded-xl bg-sky-100 p-3 text-sm font-semibold text-sky-900">{supplierNotice}</p>}
        {supplierBookingId && (
          <button type="button" onClick={() => navigate("/mailbox")}
            className="mt-3 rounded-xl bg-sky-800 px-5 py-2 font-bold text-white">
            View booking history
          </button>
        )}
        {supplierOffers.length > 0 && (
          <div className="mt-5 grid gap-4 lg:grid-cols-2">
            {supplierOffers.map((offer) => {
              const isSelected = selectedSupplierOfferId === offer.id;
              const guestCount = (offer.adults + offer.children) * offer.rooms;
              const guests = supplierGuests[offer.id] || Array.from({ length: guestCount }, () => ({ firstName: "", lastName: "" }));
              const image = offer.content?.images?.[0];
              return (
                <article key={offer.id} className="overflow-hidden rounded-2xl border border-sky-100 bg-white shadow-sm">
                  {image && <img src={image} alt={offer.hotelName} className="h-48 w-full object-cover" loading="lazy" />}
                  <div className="p-5">
                    <p className="text-xs font-black uppercase tracking-wider text-sky-800">
                      Hotelbeds {offer.supplierMode === "evaluation" ? "evaluation" : offer.supplierMode === "mock" ? "simulation" : "live supplier"}
                    </p>
                    <h3 className="mt-1 text-lg font-bold text-slate-900">{offer.hotelName}</h3>
                    <p className="text-sm text-slate-600">
                      {offer.content?.address || [offer.zoneName, offer.destinationName || supplierSearch.destination].filter(Boolean).join(", ")}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">Stay: {offer.checkIn} to {offer.checkOut}</p>
                    <p className="mt-3 font-semibold text-slate-800">{offer.roomName}{offer.boardName ? ` · ${offer.boardName}` : ""}</p>
                    <p className="mt-1 text-sm text-slate-600">
                      {offer.availableRooms} rooms reported · {offer.adults} adult(s), {offer.children} child(ren) per room · {offer.rooms} room(s)
                    </p>
                    <p className="mt-3 text-xl font-black text-sky-900">{formatSupplierPrice(offer.price, offer.currency)}</p>
                    <p className="text-xs text-slate-500">
                      {offer.priceSource === "net" ? "Supplier net rate; tax inclusion may vary." : "Price returned by Hotelbeds; confirm applicable taxes below."}
                      {" "}Payment: {offer.paymentType || "not specified"}.
                    </p>
                    {offer.taxes && <p className="mt-2 break-words text-xs text-slate-600">Supplier taxes/fees: {JSON.stringify(offer.taxes)}</p>}
                    {offer.priceBreakdown && (
                      <details className="mt-2 text-xs text-slate-700">
                        <summary className="cursor-pointer font-bold">Supplier price breakdown</summary>
                        <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-2">{JSON.stringify(offer.priceBreakdown, null, 2)}</pre>
                      </details>
                    )}
                    <p className="mt-2 text-xs text-slate-600">
                      Cancellation: {offer.cancellationPolicies.length
                        ? offer.cancellationPolicies.map((policy) => [
                          policy.from ? `from ${policy.from}` : "",
                          policy.amount != null ? `${policy.amount} ${offer.currency}` : "",
                          policy.description || "",
                        ].filter(Boolean).join(" — ")).join("; ")
                        : "No cancellation terms returned; verify with the supplier before booking."}
                    </p>
                    {offer.content?.images?.length > 1 && (
                      <div className="mt-3 flex gap-2 overflow-x-auto">
                        {offer.content.images.slice(1, 5).map((photo) => (
                          <img key={photo} src={photo} alt={offer.hotelName} className="h-16 w-24 rounded-lg object-cover" loading="lazy" />
                        ))}
                      </div>
                    )}
                    <div className="mt-4 flex flex-wrap gap-2">
                      <button type="button" onClick={() => loadSupplierHotelDetails(offer.id)}
                        className="rounded-xl border border-sky-700 px-4 py-2 text-sm font-bold text-sky-800">
                        {offer.content ? "Refresh hotel details" : "Load hotel details and photos"}
                      </button>
                      <button type="button" onClick={() => {
                        setSelectedSupplierOfferId(isSelected ? "" : offer.id);
                        setSupplierGuests((current) => current[offer.id] ? current : {
                          ...current,
                          [offer.id]: Array.from({ length: guestCount }, () => ({ firstName: "", lastName: "" })),
                        });
                      }}
                        disabled={offer.paymentType !== "AT_HOTEL" && offer.supplierMode !== "mock"}
                        className="rounded-xl bg-sky-800 px-4 py-2 text-sm font-bold text-white disabled:cursor-not-allowed disabled:bg-slate-400">
                        {isSelected ? "Close booking form" : "Review rate and book"}
                      </button>
                    </div>
                    {isSelected && (
                      <div className="mt-4 rounded-xl bg-slate-50 p-4">
                        <p className="mb-3 text-sm font-bold text-slate-900">
                          Guest names · {offer.paymentType === "AT_HOTEL" ? "pay at the property" : "supplier payment unavailable"}
                        </p>
                        {guests.map((guest, index) => (
                          <div key={index} className="mb-3 grid gap-2 sm:grid-cols-2">
                            <input aria-label={`Guest ${index + 1} first name`} value={guest.firstName}
                              onChange={(event) => setSupplierGuests((current) => ({
                                ...current,
                                [offer.id]: (current[offer.id] || guests).map((item, itemIndex) =>
                                  itemIndex === index ? { ...item, firstName: event.target.value } : item),
                              }))}
                              placeholder={`Guest ${index + 1} first name`} maxLength={80}
                              className="rounded-lg border border-slate-300 px-3 py-2" />
                            <input aria-label={`Guest ${index + 1} last name`} value={guest.lastName}
                              onChange={(event) => setSupplierGuests((current) => ({
                                ...current,
                                [offer.id]: (current[offer.id] || guests).map((item, itemIndex) =>
                                  itemIndex === index ? { ...item, lastName: event.target.value } : item),
                              }))}
                              placeholder={`Guest ${index + 1} last name`} maxLength={80}
                              className="rounded-lg border border-slate-300 px-3 py-2" />
                          </div>
                        ))}
                        {pendingPriceApprovalId === offer.id && (
                          <p className="mb-3 rounded-lg bg-amber-100 p-3 text-sm font-bold text-amber-950">
                            The displayed amount changed after supplier verification. Your next click explicitly accepts the updated total of {formatSupplierPrice(offer.price, offer.currency)}.
                          </p>
                        )}
                        <button type="button" onClick={() => submitSupplierBooking(offer)}
                          className="rounded-xl bg-emerald-700 px-5 py-3 font-bold text-white">
                          {pendingPriceApprovalId === offer.id ? "Accept updated price and book" : `Confirm at ${formatSupplierPrice(offer.price, offer.currency)}`}
                        </button>
                        <p className="mt-2 text-xs text-slate-500">
                          Hotelbeds bookings use the supplier’s payment terms. TravelHub does not charge this rate through Razorpay.
                        </p>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
      {error && <p style={{ color: "red" }}>{error}</p>}
      {loading && <p>Loading hotels...</p>}

      {hotels.map((hotel, i) => (
        <div
          key={i}
          onClick={() =>
            navigate("/hotel-details", {
              state: hotel,
            })
          }
          className="bg-white rounded-xl shadow-lg p-4 mb-4 cursor-pointer hover:shadow-2xl transition"
        >
          <h3 className="text-xl font-bold">
            {hotel.name}
          </h3>

          <p className="text-gray-500">
            {hotel.vicinity}
          </p>
          <p className="mt-2 text-xs font-bold uppercase tracking-wider text-slate-500">
            Discovery listing · no TravelHub inventory
          </p>

          <button className="mt-3 bg-orange-500 text-white px-4 py-2 rounded-lg">
            View Details
          </button>
        </div>
      ))}
    </div>
  );
}