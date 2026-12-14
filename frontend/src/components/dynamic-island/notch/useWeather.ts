import { useEffect, useState } from 'react';

/**
 * Real weather from Open-Meteo (free, no API key). Only the city name the user typed is sent
 * (to the geocoding endpoint), then latitude/longitude to the forecast endpoint. Results are
 * cached in localStorage for 30 minutes so opening the notch doesn't refetch every time.
 */
export interface WeatherNow {
  city: string;
  temperature: number;
  high: number;
  low: number;
  code: number;
  isDay: boolean;
  fetchedAt: number;
}

export type WeatherState =
  | { status: 'idle' | 'loading' }
  | { status: 'ok'; data: WeatherNow }
  | { status: 'not_found' | 'error' };

const CACHE_KEY = 'wintheme.notch.weather.v1';
const CACHE_MS = 30 * 60_000;

/** Common Vietnamese shorthand the geocoder doesn't know. */
const CITY_ALIASES: Record<string, string> = {
  'tp.hcm': 'Ho Chi Minh City',
  'tphcm': 'Ho Chi Minh City',
  'hcm': 'Ho Chi Minh City',
  'sài gòn': 'Ho Chi Minh City',
  'sai gon': 'Ho Chi Minh City',
  'saigon': 'Ho Chi Minh City',
  'hồ chí minh': 'Ho Chi Minh City',
  'ho chi minh': 'Ho Chi Minh City',
  'hn': 'Hanoi',
  'hà nội': 'Hanoi',
  'ha noi': 'Hanoi',
  'đà nẵng': 'Da Nang',
};

function readCache(city: string): WeatherNow | null {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { query: string; data: WeatherNow };
    if (parsed.query !== city || Date.now() - parsed.data.fetchedAt > CACHE_MS) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

function writeCache(city: string, data: WeatherNow) {
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify({ query: city, data }));
  } catch {
    // ignore quota errors
  }
}

async function fetchWeather(city: string, language: string, signal: AbortSignal): Promise<WeatherNow | null> {
  const name = CITY_ALIASES[city.trim().toLowerCase()] ?? city.trim();
  const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?count=1&format=json&language=${encodeURIComponent(
    language
  )}&name=${encodeURIComponent(name)}`;
  const geo = (await fetch(geoUrl, { signal }).then((r) => r.json())) as {
    results?: { latitude: number; longitude: number; name: string }[];
  };
  const place = geo.results?.[0];
  if (!place) return null;

  const fcUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}` +
    '&current=temperature_2m,weather_code,is_day&daily=temperature_2m_max,temperature_2m_min' +
    '&timezone=auto&forecast_days=1';
  const fc = (await fetch(fcUrl, { signal }).then((r) => r.json())) as {
    current?: { temperature_2m: number; weather_code: number; is_day: number };
    daily?: { temperature_2m_max: number[]; temperature_2m_min: number[] };
  };
  if (!fc.current) throw new Error('forecast unavailable');
  return {
    city: place.name,
    temperature: Math.round(fc.current.temperature_2m),
    high: Math.round(fc.daily?.temperature_2m_max?.[0] ?? fc.current.temperature_2m),
    low: Math.round(fc.daily?.temperature_2m_min?.[0] ?? fc.current.temperature_2m),
    code: fc.current.weather_code,
    isDay: fc.current.is_day === 1,
    fetchedAt: Date.now(),
  };
}

/** `city` should be the committed value (not every keystroke). */
export function useWeather(city: string, language: string): WeatherState {
  const [state, setState] = useState<WeatherState>(() => {
    const cached = city.trim() ? readCache(city.trim()) : null;
    return cached ? { status: 'ok', data: cached } : { status: 'idle' };
  });

  useEffect(() => {
    const query = city.trim();
    if (!query) {
      setState({ status: 'idle' });
      return;
    }
    const cached = readCache(query);
    if (cached) {
      setState({ status: 'ok', data: cached });
      return;
    }
    const controller = new AbortController();
    setState((prev) => (prev.status === 'ok' ? prev : { status: 'loading' }));
    fetchWeather(query, language, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        if (!data) {
          setState({ status: 'not_found' });
          return;
        }
        writeCache(query, data);
        setState({ status: 'ok', data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: 'error' });
      });
    return () => controller.abort();
  }, [city, language]);

  return state;
}

/** WMO weather code → i18n key suffix under `dynamic-island:weather.*`. */
export type WeatherKind =
  | 'clear'
  | 'partlyCloudy'
  | 'cloudy'
  | 'fog'
  | 'drizzle'
  | 'rain'
  | 'snow'
  | 'storm';

export function weatherKind(code: number): WeatherKind {
  if (code === 0) return 'clear';
  if (code <= 2) return 'partlyCloudy';
  if (code === 3) return 'cloudy';
  if (code === 45 || code === 48) return 'fog';
  if (code >= 51 && code <= 57) return 'drizzle';
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code >= 95) return 'storm';
  return 'cloudy';
}
