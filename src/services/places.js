import { apiUrl } from "./api";

const API_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;

export async function getHotelPhotoByName(name, location) {
  if (!API_KEY) {
    throw new Error("Google Maps API key is not configured.");
  }

  const queries = [
    [name, location].filter(Boolean).join(", "),
    name,
  ].filter(Boolean);

  for (const textQuery of new Set(queries)) {
    const response = await fetch(
      "https://places.googleapis.com/v1/places:searchText",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": API_KEY,
          "X-Goog-FieldMask": "places.displayName,places.photos",
        },
        body: JSON.stringify({
          textQuery,
          maxResultCount: 5,
        }),
      }
    );

    if (!response.ok) {
      throw new Error(`Google hotel photo lookup failed (${response.status}).`);
    }

    const data = await response.json();
    const photoName = data.places
      ?.map((place) => place.photos?.[0]?.name)
      .find(Boolean);

    if (photoName) {
      return `https://places.googleapis.com/v1/${photoName}/media?maxWidthPx=1600&maxHeightPx=1000&key=${API_KEY}`;
    }
  }

  return null;
}

export function cacheHotelPhoto(name, location, photoUrl) {
  if (!photoUrl) {
    return;
  }

  localStorage.setItem(getHotelPhotoCacheKey(name, location), photoUrl);
}

function getHotelPhotoCacheKey(name, location) {
  return (
    `travelhub:booking-photo:${(name || "").trim().toLowerCase()}:` +
    `${(location || "").trim().toLowerCase()}`
  );
}

export function clearCachedHotelPhoto(name, location) {
  localStorage.removeItem(getHotelPhotoCacheKey(name, location));
}

async function getFallbackHotelPhoto(name, location) {
  const searchLocation =
    location?.split(",").slice(-2).join(",").trim() || name;
  const query = new URLSearchParams({
    city: searchLocation,
    count: "1",
  });
  const response = await fetch(`${apiUrl}/hotel-images?${query}`);

  if (!response.ok) {
    throw new Error(`Hotel photo fallback failed (${response.status}).`);
  }

  const data = await response.json();

  if (!data.success) {
    throw new Error(data.message || "Hotel photo fallback failed.");
  }

  return data.photos?.find((photo) => typeof photo?.url === "string")?.url || null;
}

export async function getHotelPhotoByQuery(
  name,
  location,
  { useFallbackOnly = false } = {}
) {
  if (!name && !location) {
    return null;
  }

  const cacheKey = getHotelPhotoCacheKey(name, location);
  const cachedPhoto = localStorage.getItem(cacheKey);

  if (cachedPhoto && !useFallbackOnly) {
    return cachedPhoto;
  }

  let photoUrl = null;

  if (API_KEY && !useFallbackOnly) {
    try {
      photoUrl = await getHotelPhotoByName(name, location);
    } catch (error) {
      console.warn("Google hotel photo lookup failed; trying the server fallback.", error);
    }
  }

  if (!photoUrl) {
    photoUrl = await getFallbackHotelPhoto(name, location);
  }

  if (photoUrl) {
    cacheHotelPhoto(name, location, photoUrl);
  }

  return photoUrl;
}

export function getLocation() {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject);
  });
}

async function fetchFallbackPlaces(query, latitude, longitude) {
  const delta = 0.05;
  const viewbox = `${longitude - delta},${latitude + delta},${longitude + delta},${latitude - delta}`;
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=15&q=${encodeURIComponent(query)}&viewbox=${viewbox}&bounded=1`;

  try {
    const res = await fetch(url);
    if (!res.ok) return [];
    const data = await res.json();
    return data.map((item) => ({
      name: item.display_name.split(",")[0],
      vicinity: item.display_name,
    }));
  } catch (error) {
    console.error("fetchFallbackPlaces error:", error);
    return [];
  }
}

export async function getNearbyPlaces(type, coords) {
  let latitude;
  let longitude;

  if (coords && typeof coords.lat === "number" && typeof coords.lng === "number") {
    latitude = coords.lat;
    longitude = coords.lng;
  } else {
    const position = await getLocation();
    latitude = position.coords.latitude;
    longitude = position.coords.longitude;
  }

  const url = `https://maps.googleapis.com/maps/api/place/nearbysearch/json?location=${latitude},${longitude}&radius=3000&type=${type}&key=${API_KEY}`;

  let googleResults = [];

  try {
    const res = await fetch(url);
    if (res.ok) {
      const data = await res.json();
      googleResults = data.results || [];
    } else {
      console.warn(`Places API request failed: ${res.status}`);
    }
  } catch (error) {
    console.error("getNearbyPlaces Google fetch error:", error);
  }

  if (googleResults.length > 0) {
    return googleResults;
  }

  const fallbackQuery = type === "lodging" ? "hotel" : type === "taxi_stand" ? "taxi stand" : type;
  return await fetchFallbackPlaces(fallbackQuery, latitude, longitude);
}