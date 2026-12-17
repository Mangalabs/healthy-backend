import {
  CurrentConditions,
  DayForecast,
  HourForecast,
  ModelForecast,
  RainLevel,
  Sky,
  SkyState,
} from '../weather.types';

export const OPEN_METEO_FIELDS = {
  current:
    'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,' +
    'weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,uv_index',
  hourly: 'temperature_2m,precipitation_probability,weather_code',
  daily:
    'weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,' +
    'precipitation_probability_max,precipitation_sum,uv_index_max,wind_speed_10m_max',
};

export function openMeteoUrl(
  base: string,
  lat: number,
  lon: number,
  key: string | null = null,
): string {
  return (
    `${base}/v1/forecast?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}` +
    `&current=${OPEN_METEO_FIELDS.current}&hourly=${OPEN_METEO_FIELDS.hourly}` +
    `&daily=${OPEN_METEO_FIELDS.daily}&timezone=auto&forecast_days=5&forecast_hours=24` +
    (key ? `&apikey=${encodeURIComponent(key)}` : '')
  );
}

/** Critérios do app (não são classificações oficiais). */
export const THRESHOLDS = {
  hotApparent: 39,
  coldApparent: 15,
  dryHumidity: 30,
  windSpeed: 40,
  windGusts: 60,
};

/** Códigos de tempo da OMM. */
const CODES: Record<number, [Sky, RainLevel, string]> = {
  0: ['clear', 'none', 'Céu limpo'],
  1: ['clear', 'none', 'Poucas nuvens'],
  2: ['partly_cloudy', 'none', 'Parcialmente nublado'],
  3: ['cloudy', 'none', 'Nublado'],
  45: ['fog', 'none', 'Neblina'],
  48: ['fog', 'none', 'Neblina'],
  51: ['cloudy', 'light', 'Garoa'],
  53: ['cloudy', 'light', 'Garoa'],
  55: ['cloudy', 'light', 'Garoa forte'],
  56: ['cloudy', 'light', 'Garoa gelada'],
  57: ['cloudy', 'light', 'Garoa gelada'],
  61: ['cloudy', 'light', 'Chuva fraca'],
  63: ['cloudy', 'moderate', 'Chuva moderada'],
  65: ['cloudy', 'heavy', 'Chuva intensa'],
  66: ['cloudy', 'light', 'Chuva gelada'],
  67: ['cloudy', 'moderate', 'Chuva gelada'],
  71: ['cloudy', 'none', 'Neve'],
  73: ['cloudy', 'none', 'Neve'],
  75: ['cloudy', 'none', 'Neve'],
  77: ['cloudy', 'none', 'Neve'],
  80: ['cloudy', 'light', 'Pancadas de chuva fracas'],
  81: ['cloudy', 'moderate', 'Pancadas de chuva'],
  82: ['cloudy', 'heavy', 'Pancadas de chuva fortes'],
  85: ['cloudy', 'none', 'Neve'],
  86: ['cloudy', 'none', 'Neve'],
  95: ['cloudy', 'moderate', 'Trovoadas'],
  96: ['cloudy', 'heavy', 'Tempestade com granizo'],
  99: ['cloudy', 'heavy', 'Tempestade com granizo'],
};

export function describeSky(
  code: number,
  gusts: number | null = null,
): SkyState {
  const [sky, rain, label] = CODES[code] ?? CODES[3];
  const thunder = code >= 95;
  const storm =
    code === 96 ||
    code === 99 ||
    (thunder && (gusts ?? 0) >= THRESHOLDS.windGusts);
  return {
    sky,
    rain,
    thunder,
    storm,
    label: storm && code === 95 ? 'Tempestade' : label,
  };
}

const num = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/** "2026-12-16T00:15" no horário do lugar -> ISO com o fuso. */
export function withOffset(time: string, offsetSeconds: number): string {
  const sign = offsetSeconds < 0 ? '-' : '+';
  const total = Math.abs(offsetSeconds) / 60;
  const hours = String(Math.floor(total / 60)).padStart(2, '0');
  const minutes = String(total % 60).padStart(2, '0');
  return `${time}:00${sign}${hours}:${minutes}`;
}

export function parseOpenMeteo(body: any): ModelForecast {
  const offset: number = body.utc_offset_seconds ?? 0;
  const at = (time: string) => withOffset(time, offset);

  let current: CurrentConditions | null = null;
  const c = body.current;
  if (c?.time) {
    const gusts = num(c.wind_gusts_10m);
    const sky = describeSky(c.weather_code, gusts);
    // Choveu nos últimos 15 minutos mesmo com o código dizendo só "nublado".
    if (sky.rain === 'none' && (num(c.precipitation) ?? 0) >= 0.2) {
      sky.rain = 'light';
      sky.label = 'Chuva fraca';
    }
    const apparent = num(c.apparent_temperature);
    const humidity = num(c.relative_humidity_2m);
    const wind = num(c.wind_speed_10m);
    current = {
      ...sky,
      observedAt: at(c.time),
      temperature: num(c.temperature_2m),
      apparentTemperature: apparent,
      humidity,
      precipitationMm: num(c.precipitation),
      windSpeed: wind,
      windDirection: num(c.wind_direction_10m),
      windGusts: gusts,
      uvIndex: num(c.uv_index),
      hot: apparent !== null && apparent >= THRESHOLDS.hotApparent,
      cold: apparent !== null && apparent <= THRESHOLDS.coldApparent,
      dryAir: humidity !== null && humidity <= THRESHOLDS.dryHumidity,
      windy:
        (wind ?? 0) >= THRESHOLDS.windSpeed ||
        (gusts ?? 0) >= THRESHOLDS.windGusts,
    };
  }

  const h = body.hourly ?? {};
  const hourly: HourForecast[] = (h.time ?? []).map(
    (time: string, i: number) => ({
      ...describeSky(h.weather_code?.[i]),
      time: at(time),
      temperature: num(h.temperature_2m?.[i]),
      precipitationProbability: num(h.precipitation_probability?.[i]),
    }),
  );

  const d = body.daily ?? {};
  const daily: DayForecast[] = (d.time ?? []).map(
    (date: string, i: number) => ({
      ...describeSky(d.weather_code?.[i]),
      date,
      min: num(d.temperature_2m_min?.[i]),
      max: num(d.temperature_2m_max?.[i]),
      precipitationProbability: num(d.precipitation_probability_max?.[i]),
      precipitationMm: num(d.precipitation_sum?.[i]),
      uvMax: num(d.uv_index_max?.[i]),
      windMax: num(d.wind_speed_10m_max?.[i]),
      sunrise: d.sunrise?.[i] ? at(d.sunrise[i]) : null,
      sunset: d.sunset?.[i] ? at(d.sunset[i]) : null,
    }),
  );

  return {
    timezone: body.timezone ?? null,
    utcOffsetSeconds: offset,
    current,
    hourly,
    daily,
  };
}
