import {
    useEffect,
    useRef,
    useState,
} from "react";

import {
    cancelHotelBooking,
    getBookingHistory,
} from "../services/api";

import { useNavigate } from "react-router-dom";
import { FiArrowLeft, FiArrowRight, FiCalendar, FiCheck, FiMapPin, FiX } from "react-icons/fi";
import {
    clearCachedHotelPhoto,
    getHotelPhotoByQuery,
} from "../services/places";
import "./Mailbox.css";


export default function Mailbox() {
    const navigate = useNavigate();
    const pageRef = useRef(null);

    const [bookings, setBookings] =
        useState([]);

    const [loading, setLoading] =
        useState(true);

    const [error, setError] =
        useState("");

    const [previewImage, setPreviewImage] =
        useState(null);

    const [cancellingId, setCancellingId] =
        useState(null);

    const [searchInput, setSearchInput] = useState("");
    const [filters, setFilters] = useState({
        search: "",
        hotel: "",
        status: "",
        checkInFrom: "",
        checkInTo: "",
        checkOutFrom: "",
        checkOutTo: "",
        sort: "newest",
    });
    const [currentPage, setCurrentPage] = useState(1);
    const [pagination, setPagination] = useState({
        totalCount: 0,
        currentPage: 1,
        totalPages: 0,
        pageSize: 10,
    });

    useEffect(() => {
        const timer = setTimeout(() => {
            setFilters((current) => current.search === searchInput.trim()
                ? current
                : { ...current, search: searchInput.trim() });
            setCurrentPage(1);
        }, 250);
        return () => clearTimeout(timer);
    }, [searchInput]);

    function updateFilter(key, value) {
        setFilters((current) => ({ ...current, [key]: value }));
        setCurrentPage(1);
    }

    function clearFilters() {
        setSearchInput("");
        setFilters({
            search: "",
            hotel: "",
            status: "",
            checkInFrom: "",
            checkInTo: "",
            checkOutFrom: "",
            checkOutTo: "",
            sort: "newest",
        });
        setCurrentPage(1);
    }

    async function cancelBooking(booking) {
        const prompt = booking.booking_source?.startsWith("hotelbeds_")
            ? "Submit cancellation to Hotelbeds? Any cancellation fee or refund follows the supplier's terms and payment model."
            : "Cancel this booking? Any refund will follow the displayed 24-hour cancellation policy.";
        if (!window.confirm(prompt)) {
            return;
        }
        setCancellingId(booking.id);
        try {
            const result = await cancelHotelBooking(booking.id);
            setBookings((current) => current.map((item) => item.id === booking.id
                ? {
                    ...item,
                    status: result.status,
                    cancellation_status: item.booking_source?.startsWith("hotelbeds_")
                        ? result.status === "cancelled" ? "supplier_cancelled" : "supplier_cancellation_pending"
                        : result.refundStatus === "not_eligible"
                            ? "cancelled_no_refund"
                            : `refund_${result.refundStatus}`,
                    refund_status: result.refundStatus,
                    supplier_status: item.booking_source?.startsWith("hotelbeds_")
                        ? result.status
                        : item.supplier_status,
                }
                : item));
            alert(result.message);
        } catch (cancelError) {
            alert(cancelError.message || "Unable to cancel this booking.");
        } finally {
            setCancellingId(null);
        }
    }

    useEffect(() => {
        let frameId = 0;

        function updateBackgroundColor(event) {
            if (frameId) {
                cancelAnimationFrame(frameId);
            }

            frameId = requestAnimationFrame(() => {
                const scrollTarget = event?.target;
                const nestedScrollTarget =
                    scrollTarget instanceof HTMLElement &&
                    scrollTarget !== document.documentElement &&
                    scrollTarget !== document.body &&
                    scrollTarget.scrollHeight > scrollTarget.clientHeight;
                const scrollElement = nestedScrollTarget
                    ? scrollTarget
                    : document.scrollingElement;
                const scrollTop =
                    scrollElement?.scrollTop ?? window.scrollY;
                const scrollHeight = scrollElement?.scrollHeight ?? 0;
                const viewportHeight = scrollElement?.clientHeight ?? window.innerHeight;
                const maxScroll = Math.max(scrollHeight - viewportHeight, 1);
                const scrollProgress = Math.min(scrollTop / maxScroll, 1);
                const hue = 145 + Math.round(scrollProgress * 24);

                pageRef.current?.style.setProperty("--mailbox-scroll-hue", hue);
                frameId = 0;
            });
        }

        updateBackgroundColor();
        window.addEventListener("scroll", updateBackgroundColor, { passive: true });
        document.addEventListener("scroll", updateBackgroundColor, {
            passive: true,
            capture: true,
        });

        return () => {
            window.removeEventListener("scroll", updateBackgroundColor);
            document.removeEventListener("scroll", updateBackgroundColor, true);
            if (frameId) {
                cancelAnimationFrame(frameId);
            }
        };
    }, []);

    useEffect(() => {
        if (!previewImage) {
            return undefined;
        }

        function closeOnEscape(event) {
            if (event.key === "Escape") {
                setPreviewImage(null);
            }
        }

        window.addEventListener("keydown", closeOnEscape);
        return () => window.removeEventListener("keydown", closeOnEscape);
    }, [previewImage]);


    // =====================================================
    // LOAD BOOKINGS
    // =====================================================

    useEffect(() => {
        let active = true;

        async function loadBookings() {
            try {
                setLoading(true);
                setError("");
                const data = await getBookingHistory({
                    ...filters,
                    page: currentPage,
                    pageSize: pagination.pageSize,
                });
                const loadedBookings = data.bookings || [];
                const bookingsWithImages = await Promise.all(
                    loadedBookings.map(async (booking) => {
                        if (booking.hotel_image || booking.image) return booking;
                        try {
                            const hotelImage = await getHotelPhotoByQuery(
                                booking.hotel_name,
                                booking.hotel_location
                            );
                            return hotelImage ? { ...booking, hotel_image: hotelImage } : booking;
                        } catch (imageError) {
                            console.error(
                                `Failed to find a photo for ${booking.hotel_name}:`,
                                imageError
                            );
                            return booking;
                        }
                    })
                );
                if (!active) return;
                setBookings(bookingsWithImages);
                setPagination({
                    totalCount: data.totalCount,
                    currentPage: data.currentPage,
                    totalPages: data.totalPages,
                    pageSize: data.pageSize,
                });
                if (data.currentPage !== currentPage) setCurrentPage(data.currentPage);
            } catch (loadError) {
                if (active) {
                    console.error("Mailbox error:", loadError);
                    setError(loadError.message || "Failed to load booking mailbox.");
                }
            } finally {
                if (active) setLoading(false);
            }
        }

        loadBookings();
        return () => {
            active = false;
        };
    }, [filters, currentPage, pagination.pageSize]);


    // =====================================================
    // LOADING
    // =====================================================

    if (loading) {

        return (

            <div
                ref={pageRef}
                className="
                    mailbox-page
                    mailbox-loading
                    min-h-screen
                    bg-gray-100
                    flex
                    items-center
                    justify-center
                "
            >

                <div
                    className="
                        text-lg
                        font-semibold
                    "
                >
                    Loading your bookings...
                </div>
                <button
                    type="button"
                    onClick={() => navigate("/")}
                    className="mt-5 rounded-full border border-slate-200 bg-white px-5 py-2.5 text-sm font-bold text-slate-700 shadow-sm transition hover:bg-slate-50"
                >
                    ← Back to TravelHub
                </button>

            </div>

        );

    }


    // =====================================================
    // ERROR
    // =====================================================

    if (error) {

        return (

            <div
                className="
                    mailbox-page
                    mailbox-error
                    min-h-screen
                    bg-gray-100
                    p-8
                "
            >

                <div
                    className="
                            mailbox-error-card
                            max-w-4xl
                            mx-auto
                        bg-white
                        rounded-2xl
                        shadow-lg
                        p-8
                    "
                >

                    <h1
                        className="
                            text-3xl
                            font-bold
                            mb-4
                        "
                    >
                        Your bookings
                    </h1>

                    <button
                        type="button"
                        onClick={() => navigate("/")}
                        className="mb-5 rounded-full border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 transition hover:bg-slate-50"
                    >
                        ← Back to TravelHub
                    </button>

                    <div
                        className="
                            bg-red-100
                            text-red-700
                            p-4
                            rounded-lg
                        "
                    >
                        {error}
                    </div>

                </div>

            </div>

        );

    }


    // =====================================================
    // UI
    // =====================================================

    return (

        <div
            className="
                mailbox-page
                min-h-screen
                bg-gray-100
                py-10
                px-5
            "
        >

            <div
                className="
                    mailbox-shell
                    mx-auto
                "
            >

                {/* =================================================
                    HEADER
                ================================================= */}

                <div
                    className="
                        mailbox-intro
                        bg-white
                        rounded-2xl
                        shadow-lg
                        p-6
                        mb-6
                    "
                >

                    <div
                        className="
                            flex
                            flex-col
                            gap-5
                            sm:flex-row
                            sm:items-center
                            sm:justify-between
                        "
                    >

                        <div>

                            <p className="mailbox-eyebrow">
                                TRAVELHUB <span aria-hidden="true">/</span> RESERVATIONS
                            </p>

                            <h1
                                className="
                                    mailbox-title
                                    text-3xl
                                    font-bold
                                    text-slate-900
                                "
                            >
                                Your stays
                            </h1>


                            <p
                                className="
                                    mailbox-subtitle
                                    text-slate-500
                                    mt-1
                                "
                            >
                                Every detail for your next great escape.
                            </p>

                            <div className="mailbox-actions mt-5 flex flex-wrap gap-3">
                                <button
                                    type="button"
                                    onClick={() => navigate("/")}
                                    className="mailbox-button mailbox-button-primary inline-flex items-center gap-2 rounded-full bg-slate-900 px-5 py-2.5 text-sm font-bold text-white shadow-md transition hover:-translate-y-0.5 hover:bg-slate-700"
                                >
                                    <FiArrowLeft size={16} aria-hidden="true" />
                                    Back to dashboard
                                </button>
                                <button
                                    type="button"
                                    onClick={() => navigate("/hotels")}
                                    className="mailbox-button mailbox-button-secondary inline-flex items-center gap-2 rounded-full border border-orange-200 bg-orange-50 px-5 py-2.5 text-sm font-bold text-orange-700 transition hover:bg-orange-100"
                                >
                                    Explore stays <FiArrowRight size={16} aria-hidden="true" />
                                </button>
                            </div>

                        </div>


                        <div
                            className="
                                mailbox-count
                                bg-green-100
                                text-green-700
                                px-4
                                py-2
                                rounded-full
                                font-semibold
                            "
                        >

                            {pagination.totalCount} Booking
                            {pagination.totalCount !== 1
                                ? "s"
                                : ""}

                        </div>

                    </div>

                </div>

                <section className="mailbox-intro mb-6 rounded-2xl bg-white p-5 shadow-lg" aria-label="Filter bookings">
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                        <label className="text-sm font-semibold text-slate-700">
                            Search hotel or booking ID
                            <input
                                type="search"
                                value={searchInput}
                                onChange={(event) => setSearchInput(event.target.value)}
                                placeholder="Hotel name or exact ID"
                                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5"
                            />
                        </label>
                        <label className="text-sm font-semibold text-slate-700">
                            Hotel name starts with
                            <input
                                type="search"
                                value={filters.hotel}
                                onChange={(event) => updateFilter("hotel", event.target.value)}
                                placeholder="Filter by hotel"
                                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5"
                            />
                        </label>
                        <label className="text-sm font-semibold text-slate-700">
                            Booking status
                            <select
                                value={filters.status}
                                onChange={(event) => updateFilter("status", event.target.value)}
                                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5"
                            >
                                <option value="">All statuses</option>
                                <option value="confirmed">Confirmed</option>
                                <option value="cancellation_pending">Cancellation pending</option>
                                <option value="cancelled">Cancelled</option>
                            </select>
                        </label>
                        <label className="text-sm font-semibold text-slate-700">
                            Sort by booking date
                            <select
                                value={filters.sort}
                                onChange={(event) => updateFilter("sort", event.target.value)}
                                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5"
                            >
                                <option value="newest">Newest first</option>
                                <option value="oldest">Oldest first</option>
                            </select>
                        </label>
                        <label className="text-sm font-semibold text-slate-700">
                            Check-in from
                            <input
                                type="date"
                                value={filters.checkInFrom}
                                onChange={(event) => updateFilter("checkInFrom", event.target.value)}
                                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5"
                            />
                        </label>
                        <label className="text-sm font-semibold text-slate-700">
                            Check-in through
                            <input
                                type="date"
                                value={filters.checkInTo}
                                onChange={(event) => updateFilter("checkInTo", event.target.value)}
                                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5"
                            />
                        </label>
                        <label className="text-sm font-semibold text-slate-700">
                            Check-out from
                            <input
                                type="date"
                                value={filters.checkOutFrom}
                                onChange={(event) => updateFilter("checkOutFrom", event.target.value)}
                                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5"
                            />
                        </label>
                        <label className="text-sm font-semibold text-slate-700">
                            Check-out through
                            <input
                                type="date"
                                value={filters.checkOutTo}
                                onChange={(event) => updateFilter("checkOutTo", event.target.value)}
                                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5"
                            />
                        </label>
                    </div>
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                        <p className="text-sm text-slate-500">
                            Showing {pagination.totalCount === 0 ? 0 : (pagination.currentPage - 1) * pagination.pageSize + 1}
                            {"–"}
                            {Math.min(pagination.currentPage * pagination.pageSize, pagination.totalCount)}
                            {" of "}{pagination.totalCount} matching bookings
                        </p>
                        <button
                            type="button"
                            onClick={clearFilters}
                            className="rounded-full border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 transition hover:bg-slate-50"
                        >
                            Clear filters
                        </button>
                    </div>
                </section>


                {/* =================================================
                    NO BOOKINGS
                ================================================= */}

                {bookings.length === 0 ? (

                    <div
                        className="
                            mailbox-empty
                            bg-white
                            rounded-2xl
                            shadow-lg
                            p-12
                            text-center
                        "
                    >

                        <div
                            aria-hidden="true"
                            className="
                                mailbox-empty-mark
                                text-6xl
                                mb-5
                            "
                        >
                            <FiMapPin size={24} aria-hidden="true" />
                        </div>


                        <h2
                            className="
                                text-2xl
                                font-bold
                                mb-2
                            "
                        >
                            {pagination.totalCount === 0 && (
                                filters.search || filters.hotel || filters.status ||
                                filters.checkInFrom || filters.checkInTo ||
                                filters.checkOutFrom || filters.checkOutTo
                            ) ? "No bookings match these filters" : "No bookings yet"}
                        </h2>


                        <p
                            className="
                                text-gray-500
                            "
                        >
                            {pagination.totalCount === 0 && (
                                filters.search || filters.hotel || filters.status ||
                                filters.checkInFrom || filters.checkInTo ||
                                filters.checkOutFrom || filters.checkOutTo
                            )
                                ? "Try adjusting your search or filters."
                                : "Your confirmed hotel bookings will appear here."}
                        </p>

                        <button
                            type="button"
                            onClick={() => navigate("/hotels")}
                            className="mailbox-button mailbox-button-secondary mt-6 inline-flex items-center gap-2"
                        >
                            Explore stays <FiArrowRight size={16} aria-hidden="true" />
                        </button>

                    </div>

                ) : (

                    <>
                    <div
                        className="
                            space-y-6
                        "
                    >

                        {bookings.map(
                            (booking) => (

                                <div
                                    key={
                                        booking.id
                                    }
                                    className="
                                        mailbox-card
                                        bg-white
                                        rounded-2xl
                                        shadow-lg
                                        overflow-hidden
                                    "
                                >

                                    {/* =================================================
                                        HEADER
                                    ================================================= */}

                                    <div
                                        className="
                                                mailbox-card-header
                                                bg-gray-900
                                            text-white
                                            p-6
                                        "
                                    >

                                        {(booking.hotel_image || booking.image) && (
                                            <button
                                                type="button"
                                                className="mailbox-photo-button"
                                                aria-label={`View photo of ${booking.hotel_name}`}
                                                onClick={() => setPreviewImage({
                                                    src: booking.hotel_image || booking.image,
                                                    alt: `${booking.hotel_name} property`,
                                                })}
                                            >
                                                <img
                                                    className="mailbox-cover-image"
                                                    src={booking.hotel_image || booking.image}
                                                    alt=""
                                                    aria-hidden="true"
                                                    onError={async (event) => {
                                                        const image = event.currentTarget;
                                                        const photoButton = image.closest(".mailbox-photo-button");
                                                        image.onerror = () => photoButton?.remove();
                                                        console.error(
                                                            `Saved hotel photo failed to load for ${booking.hotel_name}; trying a fresh hotel photo.`
                                                        );

                                                        try {
                                                            clearCachedHotelPhoto(
                                                                booking.hotel_name,
                                                                booking.hotel_location
                                                            );
                                                            const freshPhoto = await getHotelPhotoByQuery(
                                                                booking.hotel_name,
                                                                booking.hotel_location,
                                                                { useFallbackOnly: true }
                                                            );

                                                            if (freshPhoto) {
                                                                image.src = freshPhoto;
                                                            } else {
                                                                photoButton?.remove();
                                                            }
                                                        } catch (imageError) {
                                                            console.error(
                                                                `Fresh hotel photo lookup failed for ${booking.hotel_name}:`,
                                                                imageError
                                                            );
                                                            photoButton?.remove();
                                                        }
                                                    }}
                                                />
                                            </button>
                                        )}

                                        <div
                                            className="
                                                flex
                                                flex-col
                                                gap-5
                                                sm:flex-row
                                                sm:items-center
                                                sm:justify-between
                                                gap-4
                                            "
                                        >

                                            <div
                                                className="mailbox-cover mailbox-cover-copy"
                                                aria-label={`${booking.hotel_name} reservation`}
                                            >
                                                <p
                                                    className="
                                                        text-sm
                                                        text-gray-300
                                                    "
                                                >
                                                    <span className="mailbox-confirmed-mark">
                                                        YOUR NEXT GETAWAY
                                                    </span>
                                                </p>


                                                <h2
                                                    className="
                                                            mailbox-hotel-name
                                                            text-2xl
                                                        font-bold
                                                        mt-1
                                                    "
                                                >
                                                    {
                                                        booking.hotel_name
                                                    }
                                                </h2>

                                                <p className="mailbox-cover-location">
                                                    <FiMapPin size={16} aria-hidden="true" />
                                                    {booking.hotel_location || "Your upcoming stay"}
                                                </p>
                                                {booking.booking_source?.startsWith("hotelbeds_") && (
                                                    <p className="mt-2 inline-flex rounded-full bg-sky-100 px-3 py-1 text-xs font-bold text-sky-900">
                                                        {booking.supplier_mode === "evaluation"
                                                            ? "EVALUATION ONLY — NOT A REAL RESERVATION"
                                                            : booking.supplier_mode === "mock"
                                                                ? "SIMULATION — NO RESERVATION EXISTS"
                                                                : "EXTERNAL HOTELBEDS BOOKING"}
                                                    </p>
                                                )}

                                            </div>


                                            <div
                                                className={`mailbox-status px-4 py-2 rounded-full font-semibold text-sm ${
                                                    booking.status === "confirmed"
                                                        ? "bg-green-500 text-white"
                                                        : "bg-slate-200 text-slate-700"
                                                }`}
                                            >
                                                <FiCheck size={14} aria-hidden="true" />
                                                {
                                                    booking.status ||
                                                    "confirmed"
                                                }
                                            </div>

                                        </div>

                                    </div>


                                    {/* =================================================
                                        DETAILS
                                    ================================================= */}

                                    <div
                                        className="
                                            mailbox-card-details
                                            p-6
                                        "
                                    >

                                        <div
                                            className="
                                                mailbox-detail-grid
                                                grid
                                                grid-cols-1
                                                md:grid-cols-2
                                                gap-6
                                            "
                                        >

                                            {/* HOTEL */}

                                            <div className="mailbox-detail-group">

                                                <h3
                                                    className="
                                                        font-semibold
                                                        text-gray-900
                                                        mb-3
                                                    "
                                                >
                                                    Property
                                                </h3>


                                                <div
                                                    className="
                                                        space-y-2
                                                        text-gray-600
                                                    "
                                                >

                                                    <p>

                                                        {booking.hotel_location || "Location details unavailable"}
                                                    </p>

                                                </div>

                                            </div>


                                            {/* CUSTOMER */}

                                            <div className="mailbox-detail-group">

                                                <h3
                                                    className="
                                                        font-semibold
                                                        text-gray-900
                                                        mb-3
                                                    "
                                                >
                                                    Guest
                                                </h3>


                                                <div
                                                    className="
                                                        space-y-2
                                                        text-gray-600
                                                    "
                                                >

                                                    <p>

                                                        <strong>
                                                            Name:
                                                        </strong>{" "}

                                                        {
                                                            booking.customer_name ||
                                                            "N/A"
                                                        }

                                                    </p>


                                                    <p>

                                                        <strong>
                                                            Email:
                                                        </strong>{" "}

                                                        {
                                                            booking.customer_email ||
                                                            "N/A"
                                                        }

                                                    </p>


                                                    <p>

                                                        <strong>
                                                            Contact:
                                                        </strong>{" "}

                                                        {
                                                            booking.customer_contact ||
                                                            "N/A"
                                                        }

                                                    </p>

                                                </div>

                                            </div>


                                            {/* DATES */}

                                            <div className="mailbox-detail-group">

                                                <h3
                                                    className="
                                                        font-semibold
                                                        text-gray-900
                                                        mb-3
                                                    "
                                                >
                                                    Stay dates
                                                </h3>


                                                <div
                                                    className="
                                                        space-y-2
                                                        text-gray-600
                                                    "
                                                >

                                                    <p>

                                                        <strong>
                                                            <FiCalendar size={15} aria-hidden="true" />
                                                            Check-in:
                                                        </strong>{" "}

                                                        {
                                                            booking.check_in ||
                                                            "N/A"
                                                        }

                                                    </p>


                                                    <p>

                                                        <strong>
                                                            <FiCalendar size={15} aria-hidden="true" />
                                                            Check-out:
                                                        </strong>{" "}

                                                        {
                                                            booking.check_out ||
                                                            "N/A"
                                                        }

                                                    </p>

                                                </div>

                                            </div>


                                            {/* PAYMENT */}

                                            <div className="mailbox-detail-group mailbox-payment">

                                                <h3
                                                    className="
                                                        font-semibold
                                                        text-gray-900
                                                        mb-3
                                                    "
                                                >
                                                    Payment
                                                </h3>


                                                <div
                                                    className="
                                                        space-y-2
                                                        text-gray-600
                                                    "
                                                >

                                                    <p>

                                                        <strong>
                                                            Amount:
                                                        </strong>{" "}

                                                        <span
                                                            className="
                                                                text-green-600
                                                                font-bold
                                                            "
                                                        >
                                                            {booking.supplier_currency
                                                                ? `${booking.supplier_currency} ${Number(booking.supplier_amount ?? booking.amount ?? 0).toLocaleString("en-IN")}`
                                                                : `₹${Number(booking.amount || 0).toLocaleString("en-IN")}`}
                                                        </span>

                                                    </p>


                                                    <p
                                                        className="
                                                            break-all
                                                        "
                                                    >

                                                        <strong>{booking.booking_source?.startsWith("hotelbeds_") ? "Supplier payment:" : "Payment ID:"}</strong>{" "}
                                                        {booking.booking_source?.startsWith("hotelbeds_")
                                                            ? booking.supplier_mode === "mock"
                                                                ? "Simulation only; no payment was taken."
                                                                : `${booking.supplier_payment_type || "Supplier terms"}; no TravelHub/Razorpay payment was taken.`
                                                            : booking.razorpay_payment_id || "N/A"}

                                                    </p>


                                                    <p
                                                        className="
                                                            break-all
                                                        "
                                                    >

                                                        <strong>{booking.booking_source?.startsWith("hotelbeds_") ? "Supplier reference:" : "Order ID:"}</strong>{" "}

                                                        {
                                                            (booking.booking_source?.startsWith("hotelbeds_")
                                                                ? booking.supplier_booking_ref
                                                                : booking.razorpay_order_id) ||
                                                            "N/A"
                                                        }

                                                    </p>
                                                    {booking.payment_status && (
                                                        <p><strong>Payment status:</strong> {booking.payment_status}</p>
                                                    )}
                                                    {booking.supplier_status && (
                                                        <p><strong>Supplier status:</strong> {booking.supplier_status}</p>
                                                    )}
                                                    {booking.supplier_cancellation_status && (
                                                        <p><strong>Supplier cancellation:</strong> {booking.supplier_cancellation_status}</p>
                                                    )}
                                                    {booking.supplier_cancellation_amount != null && (
                                                        <p><strong>Supplier cancellation amount:</strong> {booking.supplier_cancellation_currency} {Number(booking.supplier_cancellation_amount).toLocaleString("en-IN")} (supplier-reported; confirm any refund with the provider)</p>
                                                    )}
                                                    {booking.cancellation_status && (
                                                        <p><strong>Cancellation:</strong> {booking.cancellation_status}</p>
                                                    )}
                                                    {booking.refund_status && (
                                                        <p><strong>Refund status:</strong> {booking.refund_status}</p>
                                                    )}

                                                </div>

                                            </div>

                                        </div>


                                        {/* =================================================
                                            BOOKING ID
                                        ================================================= */}

                                        <div
                                            className="
                                                mailbox-card-footer
                                                border-t
                                                mt-6
                                                pt-5
                                            "
                                        >

                                            <div
                                                className="
                                                    flex
                                                    flex-col
                                                    md:flex-row
                                                    md:items-center
                                                    md:justify-between
                                                    gap-3
                                                "
                                            >

                                                <p
                                                    className="
                                                        text-slate-500
                                                    "
                                                >

                                                    <strong>
                                                        Booking ID:
                                                    </strong>{" "}

                                                    <span
                                                        className="
                                                            text-gray-900
                                                            font-semibold
                                                        "
                                                    >
                                                        BK-
                                                        {
                                                            booking.id
                                                        }
                                                    </span>

                                                </p>


                                                <p
                                                    className="
                                                        text-sm
                                                        text-gray-400
                                                    "
                                                >

                                                    Booked on{" "}

                                                    {
                                                        booking.created_at
                                                            ? new Date(
                                                                booking.created_at
                                                            ).toLocaleString(
                                                                "en-IN"
                                                            )
                                                            : "N/A"
                                                    }

                                                </p>

                                            </div>

                                            <div className="mt-5 flex flex-wrap gap-3">
                                                {(booking.reservation_id || booking.booking_source?.startsWith("hotelbeds_")) &&
                                                    booking.status === "confirmed" &&
                                                    booking.check_in > new Date().toISOString().slice(0, 10) && (
                                                    <button
                                                        type="button"
                                                        disabled={cancellingId === booking.id}
                                                        onClick={() => cancelBooking(booking)}
                                                        className="mailbox-button rounded-full border border-red-200 bg-red-50 px-4 py-2.5 text-sm font-bold text-red-700 transition hover:bg-red-100 disabled:opacity-60"
                                                    >
                                                        {cancellingId === booking.id ? "Cancelling..." : "Cancel booking"}
                                                    </button>
                                                )}
                                                <button
                                                        type="button"
                                                        onClick={() => navigate("/")}
                                                        className="mailbox-button mailbox-button-primary rounded-full bg-slate-900 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-slate-700"
                                                >
                                                        <FiArrowLeft size={15} aria-hidden="true" />
                                                        Back to dashboard
                                                </button>
                                                <button
                                                        type="button"
                                                        onClick={() => navigate("/hotels")}
                                                        className="mailbox-button mailbox-button-secondary rounded-full border border-orange-200 bg-orange-50 px-4 py-2.5 text-sm font-bold text-orange-700 transition hover:bg-orange-100"
                                                >
                                                        Explore another stay
                                                        <FiArrowRight size={15} aria-hidden="true" />
                                                </button>
                                            </div>

                                        </div>

                                    </div>

                                </div>

                            )
                        )}

                    </div>

                    <nav className="mt-6 flex flex-wrap items-center justify-center gap-4" aria-label="Booking history pages">
                        <button
                            type="button"
                            disabled={pagination.currentPage <= 1 || loading}
                            onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
                            className="mailbox-button rounded-full border border-slate-200 bg-white px-5 py-2.5 text-sm font-bold text-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            Previous
                        </button>
                        <span className="text-sm font-semibold text-slate-600">
                            Page {pagination.currentPage} of {pagination.totalPages}
                        </span>
                        <button
                            type="button"
                            disabled={pagination.currentPage >= pagination.totalPages || loading}
                            onClick={() => setCurrentPage((page) => page + 1)}
                            className="mailbox-button rounded-full border border-slate-200 bg-white px-5 py-2.5 text-sm font-bold text-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            Next
                        </button>
                    </nav>

                    </>

                )}

            </div>

            {previewImage && (
                <div
                    className="mailbox-photo-preview"
                    role="dialog"
                    aria-modal="true"
                    aria-label={`Photo preview: ${previewImage.alt}`}
                    onClick={() => setPreviewImage(null)}
                >
                    <div
                        className="mailbox-photo-preview-content"
                        onClick={(event) => event.stopPropagation()}
                    >
                        <button
                            type="button"
                            className="mailbox-photo-preview-close"
                            aria-label="Close photo preview"
                            onClick={() => setPreviewImage(null)}
                        >
                            <FiX size={22} aria-hidden="true" />
                        </button>
                        <img src={previewImage.src} alt={previewImage.alt} />
                    </div>
                </div>
            )}

        </div>

    );

}