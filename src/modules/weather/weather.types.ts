/** Formato único que o app recebe, qualquer que seja a fonte. */

export type Sky = 'clear' | 'partly_cloudy' | 'cloudy' | 'fog';
export type RainLevel = 'none' | 'light' | 'moderate' | 'heavy';

export interface SkyState {
  sky: Sky;
  rain: RainLevel;
  thunder: boolean;
  storm: boolean;
  label: string;
}

export interface CurrentConditions extends SkyState {
  observedAt: string;
  temperature: number | null;
  apparentTemperature: number | null;
  humidity: number | null;
  precipitationMm: number | null;
  windSpeed: number | null;
  windDirection: number | null;
  windGusts: number | null;
  uvIndex: number | null;
  /** Critérios do app para o pet e para a "atenção"; não são oficiais. */
  hot: boolean;
  cold: boolean;
  dryAir: boolean;
  windy: boolean;
}

export interface HourForecast extends SkyState {
  time: string;
  temperature: number | null;
  precipitationProbability: number | null;
}

export interface DayForecast extends SkyState {
  date: string;
  min: number | null;
  max: number | null;
  precipitationProbability: number | null;
  precipitationMm: number | null;
  uvMax: number | null;
  windMax: number | null;
  sunrise: string | null;
  sunset: string | null;
}

export interface ModelForecast {
  timezone: string | null;
  utcOffsetSeconds: number;
  current: CurrentConditions | null;
  hourly: HourForecast[];
  daily: DayForecast[];
}

export interface OfficialPeriod {
  period: 'manha' | 'tarde' | 'noite' | 'dia';
  summary: string;
  min: number | null;
  max: number | null;
  humidityMin: number | null;
  humidityMax: number | null;
  wind: string | null;
}

export interface OfficialDay {
  /** AAAA-MM-DD */
  date: string;
  periods: OfficialPeriod[];
}

export type AlertSource = 'INMET' | 'DEFESA_CIVIL' | 'CEMADEN';
export type AlertKind =
  'meteorological_warning' | 'civil_defense_alert' | 'risk_monitoring';

/** Um aviso como a fonte publicou, com a área que ele cobre. */
export interface SourceAlert {
  id: string;
  source: AlertSource;
  kind: AlertKind;
  issuer: string;
  event: string;
  /** Nome do nível como a fonte usa. */
  severity: string;
  /** Só para o destaque na tela: 1 discreto, 2 médio, 3 forte. */
  emphasis: 1 | 2 | 3;
  issuedAt: string | null;
  startsAt: string | null;
  endsAt: string | null;
  description: string;
  instructions: string[];
  area: string;
  url: string;
  ibgeCodes: string[];
  /** Anéis [lon, lat] para os avisos que vêm desenhados no mapa. */
  polygons: number[][][];
  /** Quando o app leu isto na fonte pela última vez. */
  checkedAt: string;
}

export type AlertMatch = 'municipality' | 'point' | 'partial';

export type OfficialAlert = Omit<SourceAlert, 'ibgeCodes' | 'polygons'> & {
  match: AlertMatch;
};

export interface Place {
  ibge: string;
  name: string;
  uf: string;
  lat: number;
  lon: number;
  source: 'gps' | 'manual';
  /** Verdadeiro quando as coordenadas são o centro do território. */
  approximate: boolean;
}

export interface Advisory {
  kind: 'storm' | 'heavy_rain' | 'heat' | 'cold' | 'dry_air' | 'wind';
  title: string;
  detail: string;
}

export interface SourceStatus {
  id: 'openmeteo' | 'inmet_forecast' | 'inmet_alerts' | 'idap' | 'cemaden';
  name: string;
  url: string;
  ok: boolean;
  updatedAt: string | null;
}

export interface WeatherReport extends ModelForecast {
  place: Place;
  official: OfficialDay[];
  alerts: OfficialAlert[];
  advisories: Advisory[];
  sources: SourceStatus[];
  generatedAt: string;
}
