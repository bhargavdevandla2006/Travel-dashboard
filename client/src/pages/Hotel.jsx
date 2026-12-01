import { useCallback, useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import {
  apiUrl,
  bookHotelSupplierOffer,
  getHotelInventory,
  getHotelSupplierOffer,
  getHotelSupplierStatus,
  searchHotelSupplier,
} from "../services/api";
import { getNearbyPlaces } from "../services/places";
import { useMap } from "../context/useMap";

function formatSupplierPrice(amount, currency) {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

function dateOffset(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/* =========================================================
   HOTEL CARD
========================================================= */

function HotelCard({
  hotel,
  index,
  displayLocation,
  navigate,
  unsplashPhoto,
}) {
  const [imageError, setImageError] = useState(false);

  /* =======================================================
     USE UNSPLASH PHOTO FIRST
  ======================================================= */

  const image =
    unsplashPhoto?.url ||
    hotel.photoUrl ||
    hotel.image ||
    hotel.photo ||
    null;

  const rating = hotel.rating;

  const reviewCount =
    hotel.user_ratings_total || 0;

  const googleAttribution =
    hotel.photoAttributions?.[0];

  return (
    <div
      className="group relative overflow-hidden rounded-[30px] border border-white/80 bg-white shadow-[0_15px_50px_rgba(15,23,42,0.08)] transition-all duration-500 hover:-translate-y-2 hover:shadow-[0_25px_70px_rgba(249,115,22,0.18)]"
      style={{
        animation:
          "hotelCardEnter 0.7s ease-out forwards",
        animationDelay:
          `${index * 100}ms`,
        opacity: 0,
      }}
    >
      {/* =================================================
          IMAGE
      ================================================= */}

      <div className="relative h-56 overflow-hidden bg-gradient-to-br from-slate-200 via-slate-300 to-slate-400">

        {!imageError && image ? (
          <img
            src={image}
            alt={hotel.name || "Hotel"}
            className="h-full w-full object-cover transition-transform duration-700 ease-out group-hover:scale-110"
            onError={() => {
              console.error(
                "❌ Hotel image failed:",
                hotel.name,
                image
              );

              setImageError(true);
            }}
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center">
            <div className="mb-3 flex h-20 w-20 items-center justify-center rounded-3xl bg-white/70 text-5xl shadow-lg backdrop-blur">
              🏨
            </div>

            <p className="text-sm font-bold text-slate-600">
              Hotel image unavailable
            </p>
          </div>
        )}

        {/* IMAGE OVERLAY */}

        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent" />

        {/* =================================================
            TOP LEFT RATING
        ================================================= */}

        <div className="absolute left-4 top-4 flex items-center gap-1 rounded-full border border-white/50 bg-white/95 px-3.5 py-2 text-sm font-black text-slate-800 shadow-lg backdrop-blur-xl">
          ⭐ {rating || "N/A"}
        </div>

        {/* =================================================
            TOP RIGHT HEART
        ================================================= */}

        <button
          onClick={(event) => {
            event.stopPropagation();
          }}
          className="absolute right-4 top-4 flex h-11 w-11 items-center justify-center rounded-full border border-white/40 bg-white/90 text-xl text-slate-600 shadow-lg backdrop-blur-xl transition-all duration-300 hover:scale-110 hover:text-red-500 active:scale-95"
        >
          ♡
        </button>

        {/* =================================================
            BOTTOM IMAGE INFO
        ================================================= */}

        <div className="absolute bottom-0 left-0 right-0 p-5">
          <div className="flex items-center justify-between gap-3">

            <div className="min-w-0">
              <p className="mb-1 text-[11px] font-bold uppercase tracking-[0.2em] text-white/70">
                Hotel stay
              </p>

              <p className="truncate text-sm font-semibold text-white">
                📍 {displayLocation || "Nearby"}
              </p>
            </div>

            {reviewCount > 0 && (
              <div className="shrink-0 rounded-full bg-black/30 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur-md">
                {reviewCount.toLocaleString()} reviews
              </div>
            )}

          </div>
        </div>

        {/* =================================================
            UNSPLASH ATTRIBUTION
        ================================================= */}

        {unsplashPhoto && (
          <div className="absolute bottom-1 left-5 right-5 truncate text-[8px] text-white/80">

            Photo by{" "}

            <a
              href={unsplashPhoto.photographerUrl}
              target="_blank"
              rel="noreferrer"
              className="underline"
              onClick={(event) => {
                event.stopPropagation();
              }}
            >
              {unsplashPhoto.photographerName}
            </a>

            {" "}on{" "}

            <a
              href={unsplashPhoto.unsplashUrl}
              target="_blank"
              rel="noreferrer"
              className="underline"
              onClick={(event) => {
                event.stopPropagation();
              }}
            >
              Unsplash
            </a>

          </div>
        )}

        {/* =================================================
            GOOGLE PHOTO ATTRIBUTION
        ================================================= */}

        {!unsplashPhoto && googleAttribution && (
          <div className="absolute bottom-1 left-5 max-w-[80%] truncate text-[8px] text-white/60">

            Photo:{" "}

            {googleAttribution.displayName ||
              "Google contributor"}

          </div>
        )}

      </div>

      {/* =================================================
          CONTENT
      ================================================= */}

      <div className="p-5">

        {/* HOTEL NAME */}

        <h2 className="line-clamp-1 text-xl font-black tracking-tight text-slate-900 transition-colors duration-300 group-hover:text-orange-500">
          {hotel.name || "Hotel"}
        </h2>

        {/* ADDRESS */}

        <p className="mt-2 line-clamp-2 min-h-[42px] text-sm leading-5 text-slate-500">
          {hotel.vicinity ||
            "Beautiful hotel in a great location"}
        </p>

        {/* FEATURES */}

        <div className="mt-4 flex flex-wrap gap-2">

          <span className="rounded-full bg-orange-50 px-3 py-1.5 text-[11px] font-bold text-orange-600">
            🛏️ Comfortable
          </span>

          <span className="rounded-full bg-slate-100 px-3 py-1.5 text-[11px] font-bold text-slate-600">
            🍳 Breakfast
          </span>

          <span className="rounded-full bg-green-50 px-3 py-1.5 text-[11px] font-bold text-green-600">
            📶 Wi-Fi
          </span>

        </div>

        {/* PRICE */}

        <div className="mt-6 flex items-end justify-between">

          <div>
            <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
              Listing type
            </p>

            <div className="mt-1">
              <span className="text-lg font-black text-slate-700">
                Discovery only
              </span>
            </div>
          </div>

          <div className="text-right">

            <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
              Guest rating
            </p>

            <p className="mt-1 text-sm font-black text-slate-700">
              {rating
                ? `${rating}/5`
                : "N/A"}
            </p>

          </div>

        </div>

        {/* BUTTONS */}

        <div className="mt-5 grid grid-cols-2 gap-3">

          {/* DETAILS */}

          <button
            onClick={() =>
              navigate("/hotel-details", {
                state: {
                  ...hotel,

                  photoUrl:
                    unsplashPhoto?.url ||
                    hotel.photoUrl ||
                    null,

                  photoAttribution:
                    unsplashPhoto
                      ? {
                          photographerName:
                            unsplashPhoto.photographerName,

                          photographerUsername:
                            unsplashPhoto.photographerUsername,

                          photographerUrl:
                            unsplashPhoto.photographerUrl,

                          unsplashUrl:
                            unsplashPhoto.unsplashUrl,
                        }
                      : null,
                },
              })
            }
            className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold text-slate-700 transition-all duration-300 hover:border-orange-300 hover:bg-orange-50 hover:text-orange-600"
          >
            View Details
          </button>

          {/* BOOK */}

          <button
            type="button"
            disabled
            title="This Google Places listing does not provide room inventory to TravelHub."
            className="cursor-not-allowed rounded-2xl bg-slate-100 px-4 py-3 text-xs font-bold text-slate-500"
          >
            Not bookable here
          </button>

        </div>

      </div>
    </div>
  );
}


/* =========================================================
   MAIN HOTELS PAGE
========================================================= */

export default function Hotels() {

  const navigate = useNavigate();

  const [hotels, setHotels] = useState([]);
  const [bookableHotels, setBookableHotels] = useState([]);
  const [inventoryError, setInventoryError] = useState("");
  const [hotelPhotos, setHotelPhotos] = useState([]);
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

  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  const { location: routeLocation } = useParams();
  const { location: mapLocation } = useMap();

  useEffect(() => {
    let active = true;
    getHotelInventory()
      .then(({ hotels: inventory }) => {
        if (active) setBookableHotels(inventory || []);
      })
      .catch((inventoryLoadError) => {
        if (active) {
          setInventoryError(inventoryLoadError.message);
          console.error("Internal hotel inventory load failed:", inventoryLoadError);
        }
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
        if (active) {
          setSupplierError(
            statusError.status === 404
              ? "Hotel supplier status endpoint is missing on the backend (404). Redeploy the backend with the current hotel supplier routes."
              : statusError.message || "Unable to check external hotel supplier availability."
          );
        }
      });
    return () => {
      active = false;
    };
  }, []);


  /* =======================================================
     LOAD HOTELS
  ======================================================= */

  /* =======================================================
     GEOCODE LOCATION
  ======================================================= */

  const geocodeLocation = useCallback(async (name) => {

    try {

      const response = await fetch(
        `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
          name
        )}&format=json&limit=1`
      );

      if (!response.ok) {
        return null;
      }

      const results = await response.json();

      if (!results.length) {
        return null;
      }

      return {
        lat: parseFloat(results[0].lat),
        lng: parseFloat(results[0].lon),
      };

    } catch (error) {

      console.error(
        "Geocoding error:",
        error
      );

      return null;
    }
  }, []);


  /* =======================================================
     LOAD UNSPLASH HOTEL PHOTOS
  ======================================================= */

  const loadHotelPhotos = useCallback(async (
    city,
    count,
    cancelled = false
  ) => {

    try {

      console.log(
        "📸 Loading Unsplash hotel photos for:",
        city
      );

      const response = await fetch(
        `${apiUrl}/hotel-images?city=${encodeURIComponent(
          city
        )}&count=${count}`
      );

      if (!response.ok) {

        console.error(
          "❌ Hotel photo API failed:",
          response.status
        );

        /*
           IMPORTANT:

           Do NOT clear existing photos here.

           Another request may already have successfully
           loaded photos.
        */

        return;

      }

      const data = await response.json();

      console.log(
        "📸 Unsplash photos:",
        data
      );

      /*
         Ignore this response if the component was
         already replaced by another location request.
      */

      if (cancelled) {
        console.log(
          "⚠️ Ignoring stale Unsplash response"
        );

        return;
      }

      /*
         ONLY update hotelPhotos when we actually
         received photos.

         This prevents:

         Request 1 → photos
         Request 2 → []
         Request 2 overwriting Request 1.
      */

      if (
        data.success &&
        Array.isArray(data.photos) &&
        data.photos.length > 0
      ) {

        console.log(
          `✅ Received ${data.photos.length} Unsplash photos`
        );

        setHotelPhotos(
          data.photos
        );

      } else {

        console.warn(
          "⚠️ Unsplash returned no photos. Keeping existing photos."
        );

      }

    } catch (error) {

      console.error(
        "❌ Hotel photo loading error:",
        error
      );

      /*
         IMPORTANT:

         Do not erase existing photos if a second
         request fails.
      */
    }
  }, []);


  /* =======================================================
     LOAD HOTELS
  ======================================================= */

  const loadHotels = useCallback(async (cancelled = false) => {

    setError(null);
    setLoading(true);

    let coords = mapLocation;

    let cityName =
      routeLocation
        ? decodeURIComponent(routeLocation)
        : mapLocation?.name || "hotel";


    /* =====================================================
       CLEAR PHOTOS WHEN LOCATION ACTUALLY CHANGES
    ===================================================== */

    setHotelPhotos([]);


    /* =====================================================
       GET COORDINATES
    ===================================================== */

    if (routeLocation) {

      const geocoded =
        await geocodeLocation(
          routeLocation
        );

      if (cancelled) {
        return;
      }

      if (!geocoded) {

        setError(
          "Unable to find location for hotels."
        );

        setHotels([]);
        setHotelPhotos([]);
        setLoading(false);

        return;
      }

      coords = geocoded;
    }


    try {

      /* ===================================================
         GET HOTELS FROM GOOGLE PLACES
      =================================================== */

      const data =
        await getNearbyPlaces(
          "lodging",
          coords
        );

      if (cancelled) {
        return;
      }

      console.log(
        "🏨 HOTELS FROM SERVICE:",
        data
      );

      const hotelList =
        Array.isArray(data)
          ? data
          : [];

      setHotels(
        hotelList
      );


      /* ===================================================
         GET UNSPLASH PHOTOS
      =================================================== */

      if (
        hotelList.length > 0 &&
        !cancelled
      ) {

        await loadHotelPhotos(
          cityName,
          hotelList.length,
          cancelled
        );

      } else {

        if (!cancelled) {
          setHotelPhotos([]);
        }

      }

    } catch (error) {

      if (cancelled) {
        return;
      }

      console.error(
        "Hotel load error:",
        error
      );

      setError(
        "Unable to load hotels."
      );

      setHotels([]);

      /*
         Keep existing photos instead of
         unnecessarily destroying them.
      */

    } finally {

      if (!cancelled) {
        setLoading(false);
      }

    }
  }, [geocodeLocation, loadHotelPhotos, mapLocation, routeLocation]);

  useEffect(() => {
    let cancelled = false;
    const request = setTimeout(() => {
      void loadHotels(cancelled);
    }, 0);

    return () => {
      cancelled = true;
      clearTimeout(request);
    };
  }, [loadHotels]);


  /* =======================================================
     DISPLAY LOCATION
  ======================================================= */

  const displayLocation =
    routeLocation
      ? decodeURIComponent(routeLocation)
      : mapLocation?.name;

  async function searchExternalHotels(event) {
    event.preventDefault();
    setSupplierError("");
    setSupplierNotice("");
    setSupplierBookingId("");
    setSupplierLoading(true);
    try {
      const location = await geocodeLocation(supplierSearch.destination);
      if (!location) throw new Error("Unable to find that destination. Check the spelling and try again.");
      const childAges = childAgesInput.trim()
        ? childAgesInput.split(",").map(age => age.trim()).filter(Boolean).map(Number)
        : [];
      const result = await searchHotelSupplier({
        ...supplierSearch,
        childAges,
        latitude: location.lat,
        longitude: location.lng,
      });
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
      const result = await bookHotelSupplierOffer(offer.id, {
        guests: supplierGuests[offer.id] || [],
        acceptPrice: true,
      });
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

    <div className="min-h-screen bg-[#f8fafc]">

      {/* =================================================
          HERO HEADER
      ================================================= */}

      <section className="relative overflow-hidden border-b border-slate-200 bg-white">

        <div className="absolute -right-32 -top-32 h-96 w-96 rounded-full bg-orange-200/30 blur-3xl" />

        <div className="absolute -left-32 top-20 h-80 w-80 rounded-full bg-blue-200/20 blur-3xl" />

        <div className="relative mx-auto max-w-7xl px-5 py-12 md:px-8 md:py-16">

          <div className="flex flex-col gap-7 md:flex-row md:items-end md:justify-between">

            <div>

              <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex items-center gap-2 rounded-full border border-orange-100 bg-orange-50 px-4 py-2 text-xs font-black uppercase tracking-[0.2em] text-orange-600">
                ✦ Premium stays
                </div>
                <button
                  type="button"
                  onClick={() => navigate("/")}
                  className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white/80 px-4 py-2 text-sm font-bold text-slate-700 transition hover:border-orange-200 hover:bg-orange-50 hover:text-orange-700"
                >
                  <span aria-hidden="true">←</span> Travel dashboard
                </button>
              </div>

              <h1 className="text-4xl font-black tracking-tight text-slate-950 md:text-6xl">

                Find your

                <span className="block bg-gradient-to-r from-orange-500 to-orange-700 bg-clip-text text-transparent">
                  perfect stay
                </span>

              </h1>

              <p className="mt-4 max-w-2xl text-sm leading-6 text-slate-500 md:text-base">
                Discover hotels near your destination,
                explore their locations and choose a
                comfortable stay for your journey.
              </p>

            </div>

            {!loading &&
              hotels.length > 0 && (

                <div className="rounded-3xl border border-orange-100 bg-white px-6 py-5 shadow-xl shadow-orange-100/50">

                  <p className="text-3xl font-black text-orange-500">
                    {hotels.length}
                  </p>

                  <p className="mt-1 text-xs font-bold uppercase tracking-wider text-slate-400">
                    Hotels found
                  </p>

                </div>

              )}

          </div>


          {/* LOCATION CHIP */}

          {displayLocation && (

            <div className="mt-8 inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-5 py-2.5 text-sm font-semibold text-slate-600">

              📍

              <span>
                Hotels near {displayLocation}
              </span>

            </div>

          )}

        </div>

      </section>

          <section className="mx-auto max-w-7xl px-5 pt-9 md:px-8">
            <div className="rounded-[30px] border border-emerald-100 bg-gradient-to-br from-emerald-50 via-white to-teal-50 p-6 shadow-[0_16px_45px_rgba(16,120,91,0.08)] md:p-8">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <p className="text-xs font-black uppercase tracking-[0.2em] text-emerald-700">TravelHub inventory</p>
                  <h2 className="mt-2 text-2xl font-black text-slate-900">Stays you can book here</h2>
                  <p className="mt-2 text-sm text-slate-600">Live room availability and prices come from our internal inventory.</p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate("/admin/hotel-inventory")}
                  className="rounded-full border border-emerald-200 bg-white px-4 py-2 text-sm font-bold text-emerald-800 transition hover:bg-emerald-50"
                >
                  Inventory setup
                </button>
              </div>
              {inventoryError && (
                <p role="alert" className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{inventoryError}</p>
              )}
              {bookableHotels.length > 0 ? (
                <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {bookableHotels.map((hotel) => (
                    <article key={hotel.room_type_id} className="overflow-hidden rounded-2xl border border-white bg-white shadow-sm">
                      <img src={hotel.image || ""} alt="" className="h-40 w-full object-cover" />
                      <div className="p-5">
                        <h3 className="text-lg font-black text-slate-900">{hotel.hotel_name}</h3>
                        <p className="mt-1 text-sm text-slate-500">{hotel.location}</p>
                        <p className="mt-4 text-sm font-semibold text-slate-700">{hotel.room_type_name} · ₹{(hotel.price_paise / 100).toLocaleString("en-IN")} / night</p>
                        <p className="mt-1 text-xs text-emerald-700">{hotel.total_rooms} rooms in inventory; dates are checked before payment.</p>
                        <button
                          type="button"
                          onClick={() => navigate("/booking", {
                            state: {
                              name: hotel.hotel_name,
                              vicinity: hotel.location,
                              image: hotel.image,
                              price_paise: hotel.price_paise,
                              total_rooms: hotel.total_rooms,
                              room_type_id: hotel.room_type_id,
                              room_type_name: hotel.room_type_name,
                            },
                          })}
                          className="mt-5 w-full rounded-xl bg-emerald-700 px-4 py-3 text-sm font-bold text-white transition hover:bg-emerald-800"
                        >
                          Choose dates and book
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              ) : !inventoryError ? (
                <p className="mt-5 rounded-2xl border border-dashed border-emerald-200 bg-white/70 p-5 text-sm font-medium text-slate-600">
                  No TravelHub rooms are bookable yet. The inventory administrator must set verified room counts and nightly prices first. Google Places results below are discovery-only and cannot be booked through this app.
                </p>
              ) : null}
            </div>
          </section>

          <section className="mx-auto max-w-7xl px-5 pt-9 md:px-8">
            <div className="rounded-[30px] border border-sky-200 bg-gradient-to-br from-sky-50 via-white to-indigo-50 p-6 shadow-[0_16px_45px_rgba(30,64,175,0.08)] md:p-8">
              <p className="text-xs font-black uppercase tracking-[0.2em] text-sky-800">External supplier inventory</p>
              <h2 className="mt-2 text-2xl font-black text-slate-900">Search Hotelbeds rooms</h2>
              <p className="mt-2 text-sm text-slate-600">External supplier rates are separate from TravelHub inventory. Google Places remains discovery-only.</p>
              {supplierStatus?.mode === "evaluation" && (
                <p className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm font-semibold text-amber-900">
                  Hotelbeds evaluation mode: test bookings are not real property reservations and do not charge a payment method.
                </p>
              )}
              {supplierStatus?.mode === "mock" && (
                <p className="mt-4 rounded-xl border border-amber-400 bg-amber-100 p-3 text-sm font-black text-amber-950">
                  SIMULATION ONLY: displayed property/rate data is fabricated; no supplier is contacted and no reservation exists.
                </p>
              )}
              {supplierStatus?.mode === "production" && (
                <p className="mt-4 rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-sm font-semibold text-emerald-900">
                  Live Hotelbeds inventory. Booking is only available for rates payable directly at the property.
                </p>
              )}
              {supplierStatus && !supplierStatus.enabled && (
                <p className="mt-4 rounded-xl border border-slate-200 bg-slate-100 p-3 text-sm text-slate-700">
                  External search is disabled until Hotelbeds credentials and an evaluation or production mode are configured.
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
                  <input required type="date" min={dateOffset(1)}
                    value={supplierSearch.checkIn}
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
                  <input type="text" inputMode="numeric" value={childAgesInput}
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
                    const selected = selectedSupplierOfferId === offer.id;
                    const guestCount = (offer.adults + offer.children) * offer.rooms;
                    const guests = supplierGuests[offer.id] || Array.from({ length: guestCount }, () => ({ firstName: "", lastName: "" }));
                    return (
                      <article key={offer.id} className="overflow-hidden rounded-2xl border border-sky-100 bg-white shadow-sm">
                        {offer.content?.images?.[0] && (
                          <img src={offer.content.images[0]} alt={offer.hotelName} className="h-48 w-full object-cover" loading="lazy" />
                        )}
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
                          <p className="mt-1 text-sm text-slate-600">{offer.availableRooms} rooms reported · {offer.adults} adult(s), {offer.children} child(ren) per room · {offer.rooms} room(s)</p>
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
                              setSelectedSupplierOfferId(selected ? "" : offer.id);
                              setSupplierGuests((current) => current[offer.id] ? current : {
                                ...current,
                                [offer.id]: Array.from({ length: guestCount }, () => ({ firstName: "", lastName: "" })),
                              });
                            }}
                              disabled={offer.paymentType !== "AT_HOTEL" && offer.supplierMode !== "mock"}
                              className="rounded-xl bg-sky-800 px-4 py-2 text-sm font-bold text-white disabled:cursor-not-allowed disabled:bg-slate-400">
                              {selected ? "Close booking form" : "Review rate and book"}
                            </button>
                          </div>
                          {selected && (
                            <div className="mt-4 rounded-xl bg-slate-50 p-4">
                              <p className="mb-3 text-sm font-bold text-slate-900">Guest names · pay at the property</p>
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
                                  Review the new total of {formatSupplierPrice(offer.price, offer.currency)}. Your next click accepts this updated price.
                                </p>
                              )}
                              <button type="button" onClick={() => submitSupplierBooking(offer)}
                                className="rounded-xl bg-emerald-700 px-5 py-3 font-bold text-white">
                                {pendingPriceApprovalId === offer.id ? "Accept updated price and book" : `Confirm at ${formatSupplierPrice(offer.price, offer.currency)}`}
                              </button>
                              <p className="mt-2 text-xs text-slate-500">
                                Supplier payment terms apply. TravelHub does not charge this rate through Razorpay.
                              </p>
                            </div>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          {/* =================================================
          ERROR
      ================================================= */}

      {error && (

        <div className="mx-auto max-w-7xl px-5 pt-8 md:px-8">

          <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm font-semibold text-red-600">
            {error}
          </div>

        </div>

      )}


      {/* =================================================
          LOADING
      ================================================= */}

      {loading && (

        <div className="mx-auto grid max-w-7xl gap-7 px-5 py-10 sm:grid-cols-2 lg:grid-cols-3 md:px-8">

          {[1, 2, 3, 4, 5, 6].map(
            (item) => (

              <div
                key={item}
                className="overflow-hidden rounded-[30px] bg-white shadow-sm"
              >

                <div className="h-56 animate-pulse bg-slate-200" />

                <div className="space-y-4 p-5">

                  <div className="h-6 w-3/4 animate-pulse rounded bg-slate-200" />

                  <div className="h-4 w-full animate-pulse rounded bg-slate-200" />

                  <div className="h-4 w-1/2 animate-pulse rounded bg-slate-200" />

                  <div className="flex gap-2">

                    <div className="h-7 w-24 animate-pulse rounded-full bg-slate-200" />

                    <div className="h-7 w-20 animate-pulse rounded-full bg-slate-200" />

                  </div>

                  <div className="flex justify-between pt-2">

                    <div className="h-10 w-28 animate-pulse rounded-xl bg-slate-200" />

                    <div className="h-10 w-28 animate-pulse rounded-xl bg-slate-200" />

                  </div>

                </div>

              </div>

            )
          )}

        </div>

      )}


      {/* =================================================
          HOTEL GRID
      ================================================= */}

      {!loading &&
        hotels.length > 0 && (

          <main className="mx-auto max-w-7xl px-5 py-10 md:px-8">

            <div className="mb-7 flex items-center justify-between">

              <div>

                <p className="text-xs font-black uppercase tracking-[0.2em] text-orange-500">
                  Explore
                </p>

                <h2 className="mt-1 text-2xl font-black text-slate-900">
                  Available stays
                </h2>

              </div>

              <div className="hidden rounded-full bg-white px-4 py-2 text-xs font-bold text-slate-400 shadow-sm md:block">
                Updated just now
              </div>

            </div>


            <div className="grid gap-7 sm:grid-cols-2 lg:grid-cols-3">

              {hotels.map(
                (hotel, index) => (

                  <HotelCard
                    key={
                      hotel.place_id ||
                      hotel.id ||
                      index
                    }

                    hotel={hotel}

                    index={index}

                    displayLocation={
                      displayLocation
                    }

                    navigate={navigate}

                    unsplashPhoto={
                      hotelPhotos[index] ||
                      null
                    }
                  />

                )
              )}

            </div>

          </main>

        )}


      {/* =================================================
          EMPTY
      ================================================= */}

      {!loading &&
        !error &&
        hotels.length === 0 && (

          <div className="mx-auto max-w-xl px-5 py-20">

            <div className="rounded-[35px] border border-slate-200 bg-white p-12 text-center shadow-xl">

              <div className="mx-auto flex h-24 w-24 items-center justify-center rounded-3xl bg-orange-50 text-6xl">
                🏨
              </div>

              <h2 className="mt-6 text-2xl font-black text-slate-900">
                No hotels found
              </h2>

              <p className="mt-3 text-sm leading-6 text-slate-500">
                Try searching another location
                or changing your destination.
              </p>

            </div>

          </div>

        )}


      {/* =================================================
          ANIMATION
      ================================================= */}

      <style>
        {`
          @keyframes hotelCardEnter {

            0% {
              opacity: 0;
              transform: translateY(30px) scale(0.97);
            }

            100% {
              opacity: 1;
              transform: translateY(0) scale(1);
            }

          }
        `}
      </style>

    </div>
  );
}