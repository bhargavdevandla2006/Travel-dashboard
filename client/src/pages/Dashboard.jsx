import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  FaCalendarAlt,
  FaChevronLeft,
  FaChevronRight,
  FaCloud,
  FaCloudRain,
  FaCloudSun,
  FaMapMarkerAlt,
  FaPlane,
  FaPlus,
  FaSun,
  FaWallet,
} from "react-icons/fa";

import MapView from "../components/MapView";
import Navbar from "../components/Navbar";
import Sidebar from "../components/Sidebar";
import TripCard from "../components/TripCard";
import { getDestinations, getTrips } from "../services/api";
import { useMap } from "../context/useMap";
import { useTheme } from "../context/useTheme";
import { getTripDateRange, parseDateKey, toDateKey } from "../utils/tripDates";

const panelBase =
  "rounded-3xl border p-5 shadow-sm transition-colors sm:p-6";

function formatDate(value, options = { month: "short", day: "numeric" }) {
  const date = parseDateKey(value);
  return date
    ? new Intl.DateTimeFormat(undefined, options).format(date)
    : "Dates not set";
}

function formatCurrency(value) {
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(value);
}

function getWeatherDescription(code) {
  if (code === 0) return "Clear sky";
  if (code === 1) return "Mostly clear";
  if (code === 2) return "Partly cloudy";
  if (code === 3) return "Overcast";
  if ([45, 48].includes(code)) return "Foggy";
  if ([51, 53, 55, 56, 57].includes(code)) return "Light drizzle";
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return "Rain showers";
  if ([71, 73, 75, 77, 85, 86].includes(code)) return "Snow";
  if ([95, 96, 99].includes(code)) return "Thunderstorms";
  return "Current conditions";
}

function WeatherConditionIcon({ code, ...props }) {
  if (code === 0 || code === 1) return <FaSun {...props} />;
  if ([2, 3, 45, 48].includes(code)) return <FaCloudSun {...props} />;
  if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99].includes(code)) {
    return <FaCloudRain {...props} />;
  }
  return <FaCloud {...props} />;
}

function CalendarPanel({ trips, selectedDate, onSelectDate, onOpenTrip, onChangeMonth, month }) {
  const { darkMode } = useTheme();
  const firstDay = new Date(month.getFullYear(), month.getMonth(), 1);
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const mondayOffset = (firstDay.getDay() + 6) % 7;
  const todayKey = toDateKey(new Date());
  const days = Array.from({ length: mondayOffset + daysInMonth }, (_, index) => {
    if (index < mondayOffset) return null;
    const date = new Date(month.getFullYear(), month.getMonth(), index - mondayOffset + 1);
    const dateKey = toDateKey(date);
    const tripsOnDay = trips.filter((trip) => {
      const range = getTripDateRange(trip);
      return range && date >= range.start && date <= range.end;
    });
    return { date, dateKey, tripsOnDay };
  });
  const selectedTrips = trips.filter((trip) => {
    const range = getTripDateRange(trip);
    const date = parseDateKey(selectedDate);
    return range && date && date >= range.start && date <= range.end;
  });

  return (
    <section className={`${panelBase} ${darkMode ? "border-white/10 bg-[#0b1220]" : "border-slate-200 bg-white"}`}>
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.22em] text-sky-500">Your calendar</p>
          <h2 className={`mt-1 text-lg font-bold ${darkMode ? "text-white" : "text-slate-900"}`}>
            {new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(month)}
          </h2>
        </div>
        <div className="flex gap-2">
          <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${darkMode ? "bg-white/5 text-sky-300" : "bg-sky-50 text-sky-600"}`} aria-hidden="true">
            <FaCalendarAlt />
          </span>
          <button
            type="button"
            onClick={() => onChangeMonth(-1)}
            aria-label="Previous month"
            className={`rounded-xl p-2.5 transition hover:bg-sky-500/15 ${darkMode ? "text-slate-200" : "text-slate-600"}`}
          >
            <FaChevronLeft />
          </button>
          <button
            type="button"
            onClick={() => onChangeMonth(1)}
            aria-label="Next month"
            className={`rounded-xl p-2.5 transition hover:bg-sky-500/15 ${darkMode ? "text-slate-200" : "text-slate-600"}`}
          >
            <FaChevronRight />
          </button>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-7 gap-y-2 text-center">
        {["M", "T", "W", "T", "F", "S", "S"].map((day, index) => (
          <span key={`${day}-${index}`} className="pb-2 text-[11px] font-bold uppercase text-slate-500">
            {day}
          </span>
        ))}
        {days.map((item, index) => item ? (
          <button
            key={item.dateKey}
            type="button"
            onClick={() => onSelectDate(item.dateKey)}
            aria-label={`${formatDate(item.dateKey, { weekday: "long", month: "long", day: "numeric" })}${item.tripsOnDay.length ? `, ${item.tripsOnDay.length} trip${item.tripsOnDay.length > 1 ? "s" : ""}` : ""}`}
            aria-pressed={selectedDate === item.dateKey}
            className={`relative mx-auto flex h-9 w-9 items-center justify-center rounded-xl text-sm font-semibold transition sm:h-10 sm:w-10 ${
              selectedDate === item.dateKey
                ? "bg-sky-500 text-white shadow-lg shadow-sky-500/25"
                : item.dateKey === todayKey
                  ? darkMode ? "bg-white/10 text-white ring-1 ring-sky-400" : "bg-sky-50 text-sky-700 ring-1 ring-sky-300"
                  : darkMode ? "text-slate-300 hover:bg-white/10" : "text-slate-700 hover:bg-slate-100"
            }`}
          >
            {item.date.getDate()}
            {item.tripsOnDay.length > 0 && (
              <span className={`absolute bottom-1 h-1 w-1 rounded-full ${selectedDate === item.dateKey ? "bg-white" : "bg-emerald-400"}`} />
            )}
          </button>
        ) : <span key={`empty-${index}`} className="h-9 sm:h-10" />)}
      </div>

      <div className={`mt-5 border-t pt-4 ${darkMode ? "border-white/10" : "border-slate-100"}`}>
        <div className="flex items-center justify-between gap-3">
          <p className={`text-sm font-bold ${darkMode ? "text-white" : "text-slate-900"}`}>
            {formatDate(selectedDate, { weekday: "long", month: "short", day: "numeric" })}
          </p>
          <span className="text-xs text-slate-500">
            {selectedTrips.length ? `${selectedTrips.length} trip${selectedTrips.length > 1 ? "s" : ""}` : "No trips"}
          </span>
        </div>
        {selectedTrips.length > 0 ? (
          <div className="mt-3 space-y-2">
            {selectedTrips.slice(0, 2).map((trip) => (
              <button
                key={trip.id}
                type="button"
                onClick={() => onOpenTrip(trip.id)}
                className={`block w-full truncate rounded-xl px-3 py-2 text-left text-sm ${darkMode ? "bg-white/5 text-slate-200" : "bg-slate-50 text-slate-700"}`}
              >
                <span className="mr-2 inline-block h-2 w-2 rounded-full bg-emerald-400" />
                {trip.title || trip.location}
              </button>
            ))}
          </div>
        ) : (
          <button
            type="button"
            onClick={() => onSelectDate(selectedDate, true)}
            className="mt-3 inline-flex items-center gap-2 text-sm font-semibold text-sky-500 transition hover:text-sky-400"
          >
            <FaPlus /> Plan a trip on this date
          </button>
        )}
      </div>
    </section>
  );
}

function WeatherCard({ location }) {
  const [weather, setWeather] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();

    async function loadWeather() {
      setLoading(true);
      setError("");

      try {
        const params = new URLSearchParams({
          latitude: String(location.lat),
          longitude: String(location.lng),
          current: "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code",
          timezone: "auto",
        });
        const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, {
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`Weather service returned ${response.status}.`);
        }

        const data = await response.json();
        if (!data.current || !Number.isFinite(data.current.temperature_2m)) {
          throw new Error("Weather data is unavailable for this location.");
        }
        setWeather(data.current);
      } catch (loadError) {
        if (loadError.name !== "AbortError") {
          console.error("Dashboard weather error:", loadError);
          setError(loadError.message || "Unable to load current weather.");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    loadWeather();
    return () => controller.abort();
  }, [location.lat, location.lng]);

  return (
    <section className="relative overflow-hidden rounded-3xl border border-sky-300/20 bg-gradient-to-br from-sky-600 via-blue-600 to-indigo-700 p-5 text-white shadow-lg sm:p-6">
      <div aria-hidden="true" className="pointer-events-none absolute -right-10 -top-10 h-36 w-36 rounded-full bg-white/10 blur-2xl" />
      <div className="relative">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-sky-100">Weather now</p>
            <p className="mt-1 flex items-center gap-1.5 truncate text-sm text-blue-100">
              <FaMapMarkerAlt className="shrink-0" /> {location.name}
            </p>
          </div>
          <WeatherConditionIcon code={weather?.weather_code} className="text-3xl text-amber-200" aria-hidden="true" />
        </div>
        {loading ? (
          <p className="mt-5 text-sm text-blue-100" role="status">Checking local conditions…</p>
        ) : error ? (
          <p className="mt-5 text-sm text-blue-100" role="status">{error}</p>
        ) : (
          <>
            <div className="mt-4 flex items-end gap-3">
              <p className="text-4xl font-black tracking-tight">{Math.round(weather.temperature_2m)}°</p>
              <p className="pb-1 text-sm text-blue-100">{getWeatherDescription(weather.weather_code)}</p>
            </div>
            <p className="mt-3 text-xs text-blue-100">
              Feels like {Math.round(weather.apparent_temperature)}° · Humidity {weather.relative_humidity_2m}%
            </p>
          </>
        )}
      </div>
      <span className="sr-only">Weather is based on your current map location.</span>
    </section>
  );
}

function UpcomingTrips({ trips, onCreateTrip, onOpenTrip, onScheduleTrip, darkMode }) {
  const today = toDateKey(new Date());
  const upcoming = trips
    .filter((trip) => getTripDateRange(trip) && trip.end_date >= today)
    .sort((a, b) => a.start_date.localeCompare(b.start_date))
    .slice(0, 4);
  const unscheduled = trips
    .filter((trip) => !getTripDateRange(trip))
    .slice(0, 2);

  return (
    <section className={`${panelBase} ${darkMode ? "border-white/10 bg-[#0b1220]" : "border-slate-200 bg-white"}`}>
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.22em] text-sky-500">The itinerary</p>
          <h2 className={`mt-1 text-lg font-bold ${darkMode ? "text-white" : "text-slate-900"}`}>Upcoming trips</h2>
        </div>
        <FaPlane className="text-sky-500" aria-hidden="true" />
      </div>
      {upcoming.length ? (
        <div className="mt-5 space-y-3">
          {upcoming.map((trip) => (
            <button
              key={trip.id}
              type="button"
              onClick={() => onOpenTrip(trip.id)}
              className={`flex w-full items-center gap-3 rounded-2xl p-3 text-left transition hover:ring-1 hover:ring-sky-400/40 ${darkMode ? "bg-white/5" : "bg-slate-50"}`}
            >
              <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-sky-500/15 text-sky-500">
                {trip.image ? (
                  <img src={trip.image} alt="" className="h-full w-full object-cover" loading="lazy" />
                ) : <FaMapMarkerAlt />}
              </div>
              <div className="min-w-0 flex-1">
                <p className={`truncate text-sm font-bold ${darkMode ? "text-white" : "text-slate-900"}`}>{trip.title || trip.location}</p>
                <p className="mt-0.5 truncate text-xs text-slate-500">{trip.location}</p>
                <p className="mt-1 text-xs font-semibold text-sky-500">
                  {formatDate(trip.start_date, { month: "short", day: "numeric" })} – {formatDate(trip.end_date, { month: "short", day: "numeric" })}
                </p>
              </div>
            </button>
          ))}
        </div>
      ) : (
        <div className={`mt-5 rounded-2xl border border-dashed p-5 text-center ${darkMode ? "border-white/10" : "border-slate-200"}`}>
          <p className={`text-sm font-semibold ${darkMode ? "text-slate-200" : "text-slate-700"}`}>Your next chapter is waiting.</p>
          <p className="mt-1 text-xs text-slate-500">Add dates to a trip to see it in your itinerary.</p>
          <button type="button" onClick={onCreateTrip} className="mt-4 inline-flex items-center gap-2 rounded-xl bg-sky-500 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-sky-400">
            <FaPlus /> Plan a trip
          </button>
        </div>
      )}
      {unscheduled.length > 0 && (
        <div className="mt-5 border-t border-slate-500/15 pt-4">
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-slate-500">Add dates to a saved trip</p>
          <div className="mt-2 space-y-2">
            {unscheduled.map((trip) => (
              <button
                key={trip.id}
                type="button"
                onClick={() => onScheduleTrip(trip)}
                className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm transition hover:bg-sky-500/10 ${darkMode ? "text-slate-200" : "text-slate-700"}`}
              >
                <span className="truncate">{trip.title || trip.location}</span>
                <FaCalendarAlt className="shrink-0 text-sky-500" />
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

export default function Dashboard() {
  const { darkMode } = useTheme();
  const { location } = useMap();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [trips, setTrips] = useState([]);
  const [destinationCount, setDestinationCount] = useState(0);
  const [activeTrip, setActiveTrip] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selectedDate, setSelectedDate] = useState(() => toDateKey(new Date()));
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const today = new Date();
    return new Date(today.getFullYear(), today.getMonth(), 1);
  });

  useEffect(() => {
    let active = true;

    async function loadDashboardData() {
      setLoading(true);
      setLoadError("");
      const [tripResult, destinationResult] = await Promise.allSettled([
        getTrips(),
        getDestinations(),
      ]);

      if (!active) return;

      if (tripResult.status === "fulfilled" && Array.isArray(tripResult.value)) {
        setTrips(tripResult.value);
      } else {
        console.error("Dashboard trips error:", tripResult.status === "rejected" ? tripResult.reason : "Unexpected trip response.");
        setLoadError("We couldn't load your trips. Please check your connection and try again.");
      }

      if (destinationResult.status === "fulfilled" && Array.isArray(destinationResult.value)) {
        setDestinationCount(destinationResult.value.length);
      } else {
        console.error("Dashboard destinations error:", destinationResult.status === "rejected" ? destinationResult.reason : "Unexpected destinations response.");
        setLoadError("Some dashboard data could not be loaded. Please check your connection and try again.");
      }

      setLoading(false);
    }

    loadDashboardData();
    return () => {
      active = false;
    };
  }, []);

  const filteredTrips = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return trips.filter((trip) => {
      return !query || [trip.title, trip.location].some((value) =>
        String(value || "").toLocaleLowerCase().includes(query)
      );
    });
  }, [search, trips]);
  const visibleTrips = filteredTrips.slice(activeTrip, activeTrip + 3);
  const plannedBudget = trips.reduce((total, trip) => {
    const value = Number.parseFloat(String(trip.price || "").replace(/[^0-9.]/g, ""));
    return total + (Number.isFinite(value) ? value : 0);
  }, 0);
  const visitedPlaces = new Set(trips.map((trip) => String(trip.location || "").trim().toLocaleLowerCase()).filter(Boolean)).size;

  function changeSearch(value) {
    setSearch(value);
    setActiveTrip(0);
  }

  function changeMonth(offset) {
    const nextMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + offset, 1);
    setCalendarMonth(nextMonth);
    setSelectedDate(toDateKey(nextMonth));
  }

  function selectCalendarDate(date, createTrip = false) {
    setSelectedDate(date);
    if (createTrip) {
      navigate("/add-trip", { state: { startDate: date } });
    }
  }

  return (
    <div className={`min-h-screen p-3 transition-colors duration-300 sm:p-5 ${darkMode ? "bg-[#050914]" : "bg-slate-100"}`}>
      <div className={`flex min-h-[calc(100vh-2rem)] flex-col overflow-x-clip rounded-[30px] shadow-2xl lg:flex-row ${darkMode ? "bg-[#0a1020]" : "bg-white"}`}>
        <Sidebar />

        <main className={`min-w-0 flex-1 p-3 transition-colors sm:p-5 xl:p-7 ${darkMode ? "bg-[#070b15]" : "bg-slate-50"}`}>
          <Navbar search={search} setSearch={changeSearch} sticky />

          <div className="mx-auto mt-6 max-w-[1700px] space-y-6">
            <section className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.24em] text-sky-500">Travel, thoughtfully planned</p>
                <h1 className={`mt-2 text-3xl font-black tracking-tight sm:text-4xl ${darkMode ? "text-white" : "text-slate-950"}`}>Your travel overview</h1>
                <p className={`mt-2 text-sm ${darkMode ? "text-slate-400" : "text-slate-500"}`}>
                  Plan your next escape and keep every itinerary in one place.
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate("/add-trip")}
                className="inline-flex items-center justify-center gap-2 rounded-2xl bg-sky-500 px-5 py-3 text-sm font-bold text-white shadow-lg shadow-sky-500/20 transition hover:-translate-y-0.5 hover:bg-sky-400"
              >
                <FaPlus /> Plan a trip
              </button>
            </section>

            {loadError && (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-500">
                <span>{loadError}</span>
                <button type="button" onClick={() => window.location.reload()} className="font-bold underline">Retry</button>
              </div>
            )}

            <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <article className={`${panelBase} ${darkMode ? "border-white/10 bg-[#0b1220]" : "border-slate-200 bg-white"}`}>
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-[0.17em] text-slate-500">Total trips</p>
                    <p className={`mt-3 text-2xl font-black ${darkMode ? "text-white" : "text-slate-950"}`}>{loading ? "—" : trips.length}</p>
                  </div>
                  <span className="rounded-2xl bg-sky-500/10 p-3 text-sky-500"><FaPlane className="text-xl" /></span>
                </div>
                <p className="mt-5 text-xs text-slate-500">Your saved travel plans</p>
              </article>

              <article className={`${panelBase} ${darkMode ? "border-white/10 bg-[#0b1220]" : "border-slate-200 bg-white"}`}>
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-[0.17em] text-slate-500">Planned budget</p>
                    <p className={`mt-3 text-2xl font-black ${darkMode ? "text-white" : "text-slate-950"}`}>{formatCurrency(plannedBudget)}</p>
                  </div>
                  <span className="rounded-2xl bg-emerald-500/10 p-3 text-emerald-500"><FaWallet className="text-xl" /></span>
                </div>
                <p className="mt-5 text-xs text-slate-500">{trips.filter((trip) => Number.parseFloat(String(trip.price || "").replace(/[^0-9.]/g, "")) > 0).length} trip budgets entered · estimates in INR</p>
              </article>

              <article className={`${panelBase} ${darkMode ? "border-white/10 bg-[#0b1220]" : "border-slate-200 bg-white"}`}>
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-[0.17em] text-slate-500">Destinations planned</p>
                    <p className={`mt-3 text-2xl font-black ${darkMode ? "text-white" : "text-slate-950"}`}>{visitedPlaces} <span className="text-base font-semibold text-slate-500">places</span></p>
                  </div>
                  <span className="rounded-2xl bg-violet-500/10 p-3 text-violet-500"><FaMapMarkerAlt className="text-xl" /></span>
                </div>
                <p className="mt-5 text-xs text-slate-500">{destinationCount} destination guides available</p>
              </article>

              <WeatherCard location={location} />
            </section>

            <section className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(280px,0.85fr)]">
              <div className="min-w-0 space-y-5">
                <MapView />

                <section className={`${panelBase} ${darkMode ? "border-white/10 bg-[#0b1220]" : "border-slate-200 bg-white"}`}>
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-[0.22em] text-sky-500">Your collection</p>
                      <h2 className={`mt-1 text-xl font-black ${darkMode ? "text-white" : "text-slate-950"}`}>All trips</h2>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-xs font-semibold text-slate-500">
                        {filteredTrips.length ? `${activeTrip + 1}–${Math.min(activeTrip + 3, filteredTrips.length)} of ${filteredTrips.length}` : "No matching trips"}
                      </span>
                      <button type="button" onClick={() => setActiveTrip((current) => Math.max(0, current - 3))} disabled={activeTrip === 0} aria-label="Previous trips" className="rounded-xl bg-slate-500/10 p-2.5 text-slate-500 transition hover:bg-sky-500 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"><FaChevronLeft /></button>
                      <button type="button" onClick={() => setActiveTrip((current) => Math.min(Math.max(0, filteredTrips.length - 3), current + 3))} disabled={!filteredTrips.length || activeTrip + 3 >= filteredTrips.length} aria-label="Next trips" className="rounded-xl bg-slate-500/10 p-2.5 text-slate-500 transition hover:bg-sky-500 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"><FaChevronRight /></button>
                    </div>
                  </div>
                  {visibleTrips.length ? (
                    <div className="mt-5 grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
                      {visibleTrips.map((trip) => (
                        <div key={trip.id} className="min-w-0">
                          <TripCard {...trip} />
                          {!getTripDateRange(trip) && (
                            <button
                              type="button"
                              onClick={() => navigate("/add-trip", { state: { trip } })}
                              className="mt-2 inline-flex items-center gap-2 text-xs font-bold text-sky-500 transition hover:text-sky-400"
                            >
                              <FaCalendarAlt /> Add dates to calendar
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className={`mt-5 rounded-2xl border border-dashed p-7 text-center ${darkMode ? "border-white/10" : "border-slate-200"}`}>
                      <FaPlane className="mx-auto text-2xl text-slate-400" />
                      <p className={`mt-3 text-sm font-semibold ${darkMode ? "text-slate-200" : "text-slate-700"}`}>{search ? "No trips match your search." : "Your travel story starts here."}</p>
                      {!search && <button type="button" onClick={() => navigate("/add-trip")} className="mt-3 text-sm font-bold text-sky-500">Create your first trip</button>}
                    </div>
                  )}
                </section>
              </div>

              <aside className="space-y-5">
                <CalendarPanel
                  trips={trips}
                  selectedDate={selectedDate}
                  onSelectDate={selectCalendarDate}
                  onOpenTrip={(tripId) => navigate(`/trip/${tripId}`)}
                  onChangeMonth={changeMonth}
                  month={calendarMonth}
                />
                <UpcomingTrips
                  trips={trips}
                  onCreateTrip={() => navigate("/add-trip")}
                  onOpenTrip={(tripId) => navigate(`/trip/${tripId}`)}
                  onScheduleTrip={(trip) => navigate("/add-trip", { state: { trip } })}
                  darkMode={darkMode}
                />
              </aside>
            </section>
          </div>
        </main>
      </div>
    </div>
  );
}
