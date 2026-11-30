import { useEffect, useState } from "react";
import {
  getAdminHotelInventory,
  updateAdminHotelRoomType,
} from "../services/api";

export default function HotelInventoryAdmin() {
  const [hotels, setHotels] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    getAdminHotelInventory()
      .then(({ hotels: inventory }) => {
        if (!active) return;
        setHotels(inventory || []);
        setDrafts(Object.fromEntries((inventory || []).map((hotel) => [
          hotel.room_type_id,
          {
            price: (hotel.price_paise / 100).toFixed(2),
            totalRooms: String(hotel.total_rooms),
          },
        ])));
      })
      .catch((loadError) => {
        if (active) setError(loadError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function save(roomTypeId) {
    const values = drafts[roomTypeId];
    setSavingId(roomTypeId);
    setError("");
    setNotice("");
    try {
      const result = await updateAdminHotelRoomType(roomTypeId, {
        price: Number(values.price),
        totalRooms: Number(values.totalRooms),
      });
      setHotels((current) => current.map((hotel) => hotel.room_type_id === roomTypeId
        ? {
            ...hotel,
            price_paise: result.roomType.pricePaise,
            total_rooms: result.roomType.totalRooms,
            room_active: Number(result.roomType.active),
            hotel_active: Number(result.roomType.active),
          }
        : hotel));
      setNotice(result.roomType.active
        ? "Inventory saved. This room type is now bookable."
        : "Inventory saved. This room type remains inactive until both price and room count are greater than zero.");
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSavingId(null);
    }
  }

  return (
    <main className="min-h-screen bg-gradient-to-br from-emerald-50 via-white to-teal-50 px-5 py-12">
      <div className="mx-auto max-w-4xl">
        <p className="text-xs font-black uppercase tracking-[0.2em] text-emerald-700">TravelHub operations</p>
        <h1 className="mt-2 text-3xl font-black text-slate-950">Hotel room inventory</h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-600">
          Enter verified room counts and nightly rates. Properties stay unavailable to guests until both values are configured. Room counts cannot be reduced below rooms already held or booked.
        </p>

        {error && <p role="alert" className="mt-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm font-semibold text-red-700">{error}</p>}
        {notice && <p role="status" className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-semibold text-emerald-800">{notice}</p>}

        {loading ? (
          <p className="mt-8 text-sm font-semibold text-slate-500">Loading inventory...</p>
        ) : (
          <div className="mt-8 space-y-5">
            {hotels.map((hotel) => (
              <section key={hotel.room_type_id} className="rounded-3xl border border-white bg-white/90 p-6 shadow-lg">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-xl font-black text-slate-900">{hotel.hotel_name}</h2>
                    <p className="mt-1 text-sm text-slate-500">{hotel.location} · {hotel.room_type_name}</p>
                  </div>
                  <span className={`rounded-full px-3 py-1 text-xs font-bold ${
                    hotel.room_active ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"
                  }`}>
                    {hotel.room_active ? "Bookable" : "Inactive"}
                  </span>
                </div>

                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                  <label className="text-sm font-bold text-slate-700">
                    Nightly room price (₹)
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={drafts[hotel.room_type_id]?.price ?? ""}
                      onChange={(event) => setDrafts((current) => ({
                        ...current,
                        [hotel.room_type_id]: { ...current[hotel.room_type_id], price: event.target.value },
                      }))}
                      className="mt-2 w-full rounded-xl border border-slate-200 px-4 py-3 font-semibold text-slate-900"
                    />
                  </label>
                  <label className="text-sm font-bold text-slate-700">
                    Verified total rooms
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={drafts[hotel.room_type_id]?.totalRooms ?? ""}
                      onChange={(event) => setDrafts((current) => ({
                        ...current,
                        [hotel.room_type_id]: { ...current[hotel.room_type_id], totalRooms: event.target.value },
                      }))}
                      className="mt-2 w-full rounded-xl border border-slate-200 px-4 py-3 font-semibold text-slate-900"
                    />
                  </label>
                </div>
                <button
                  type="button"
                  disabled={savingId === hotel.room_type_id}
                  onClick={() => save(hotel.room_type_id)}
                  className="mt-5 rounded-xl bg-emerald-700 px-5 py-3 text-sm font-bold text-white transition hover:bg-emerald-800 disabled:cursor-wait disabled:opacity-60"
                >
                  {savingId === hotel.room_type_id ? "Saving..." : "Save verified inventory"}
                </button>
              </section>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
