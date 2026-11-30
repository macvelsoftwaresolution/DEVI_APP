const CACHE_LIMIT = 10000;

// Reverse geocoding: GPS coordinates -> human-readable place name (cached)
//
// Google Maps Geocoding only (Phase E, legal review 26 Nov 2026). The free OpenStreetMap Nominatim
// and BigDataCloud fallbacks were removed: they received the user's SOS location with no contract
// or data-processing terms. Without GOOGLE_MAPS_API_KEY, or when Google fails, there is no place
// name: the alert keeps its GPS text and the WhatsApp map link still shows the exact spot.
export const GeocodeService = {
  // In-memory reverse geocoding cache
  geocodeCache: new Map(),

  // Oldest entry goes first, so a long-running server cannot grow without limit
  remember(key, place) {
    if (this.geocodeCache.size >= CACHE_LIMIT) {
      this.geocodeCache.delete(this.geocodeCache.keys().next().value);
    }
    this.geocodeCache.set(key, place);
  },

  // Reverse Geocode GPS coordinates to human-readable address name (e.g. Sivakasi, Tamil Nadu)
  async reverseGeocode(lat, lng, { fetchImpl = fetch, apiKey = process.env.GOOGLE_MAPS_API_KEY } = {}) {
    if (!lat || !lng) return null;
    const cacheKey = `${parseFloat(lat).toFixed(4)},${parseFloat(lng).toFixed(4)}`;
    if (this.geocodeCache.has(cacheKey)) {
      return this.geocodeCache.get(cacheKey);
    }
    if (!apiKey) return null;

    try {
      const gRes = await fetchImpl(`https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${apiKey}`, {
        signal: AbortSignal.timeout(3500),
      });
      if (gRes.ok) {
        const gData = await gRes.json();
        if (gData.status === 'OK' && gData.results && gData.results.length > 0) {
          const formatted = gData.results[0].formatted_address;
          if (formatted) {
            this.remember(cacheKey, formatted);
            return formatted;
          }
        }
      }
    } catch (_) { }

    return null;
  },
};
