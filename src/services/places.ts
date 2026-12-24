import type { Places } from "../types";
import { cached } from "../lib/cache";

// Free public services. All are replaced by fakes in tests.
const TIMEOUT = 8000;
const MINUTE = 60_000;

// `any` because each service has its own shape and only a few fields are read.
async function getJson(url: string, headers?: Record<string, string>): Promise<any> {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return res.json();
}

function createPlaces({ get = getJson, gapMs = 1000 } = {}): Places {
  // OpenStreetMap Nominatim asks for an identifying User-Agent, saved results and at most
  // one request a second. The gap is kept per server instance.
  let queue: Promise<unknown> = Promise.resolve();
  const find = cached(24 * 60 * MINUTE, async (query) => {
    const turn = queue;
    let done = () => {};
    queue = new Promise<void>((resolve) => {
      done = resolve;
    });
    await turn;
    setTimeout(done, gapMs);
    const results = await get(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(query)}`, {
      "User-Agent": "LocoMan-travel-app/2.0",
    });
    const hit = results[0];
    return hit ? { lat: Number(hit.lat), lng: Number(hit.lon), label: String(hit.display_name) } : null;
  });

  return {
    // Open-Meteo: free for non-commercial use. Its own place search only knows single names
    // ("North Goa" gave a village in Bangladesh), so the position comes from OpenStreetMap.
    weather: cached(30 * MINUTE, async (query) => {
      const place = await find(query);
      if (!place) return null;
      const data = await get(
        `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lng}` +
          "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=7&timezone=auto",
      );
      const d = data.daily;
      return {
        place: place.label,
        days: d.time.map((date: string, i: number) => ({
          date,
          code: d.weather_code[i],
          max: d.temperature_2m_max[i],
          min: d.temperature_2m_min[i],
          rain: d.precipitation_probability_max[i],
        })),
      };
    }),

    // ExchangeRate-API open endpoint: free, updated daily, needs attribution.
    rates: cached(6 * 60 * MINUTE, async (base) => {
      const data = await get(`https://open.er-api.com/v6/latest/${base}`);
      if (data.result !== "success") return null;
      return { base, updated: data.time_last_update_utc, rates: data.rates };
    }),

    locate: find,
  };
}

export { createPlaces };
