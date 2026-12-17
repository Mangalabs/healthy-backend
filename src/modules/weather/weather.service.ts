import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleDestroy,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { join } from 'node:path';
import { advisoriesFor } from './advisories';
import { AlertStore } from './alerts/alert-store';
import { parseCemadenAlerts } from './alerts/cemaden-alerts';
import { parseIdapFeed } from './alerts/idap-alerts';
import { inmetSentAt, parseInmetAlerts } from './alerts/inmet-alerts';
import { Cached, SourceCache } from './cache';
import { Municipality, PlacesService } from './geo/places.service';
import { getJson, getText } from './http';
import { parseInmetForecast } from './providers/inmet-forecast';
import { openMeteoUrl, parseOpenMeteo } from './providers/open-meteo';
import { WeatherConfig } from './weather.config';
import {
  ModelForecast,
  OfficialAlert,
  OfficialDay,
  Place,
  SourceStatus,
  WeatherReport,
} from './weather.types';

export interface PlaceQuery {
  lat?: number;
  lon?: number;
  ibge?: string;
  source?: 'gps' | 'manual';
}

const MINUTE = 60_000;

/** O feed da Defesa Civil guarda umas 12 horas: reler bem antes disso. */
const IDAP_POLL_MS = 120 * MINUTE;

const round = (value: number): number => Math.round(value * 100) / 100;

@Injectable()
export class WeatherService implements OnModuleDestroy {
  private readonly logger = new Logger(WeatherService.name);
  private readonly store: AlertStore;
  private readonly sentAt = new Map<string, string>();
  private poll: NodeJS.Timeout | null = null;

  private readonly model: SourceCache<ModelForecast>;
  private readonly official: SourceCache<OfficialDay[]>;
  private readonly inmet: SourceCache<number>;
  private readonly idap: SourceCache<number>;
  private readonly cemaden: SourceCache<number>;

  constructor(
    private readonly config: WeatherConfig,
    private readonly places: PlacesService,
  ) {
    this.store = new AlertStore(join(config.cacheDir, 'alertas.json'));

    this.model = new SourceCache(10 * MINUTE, async (key) => {
      const [lat, lon] = key.split(',').map(Number);
      const url = openMeteoUrl(
        config.openMeteoUrl,
        lat,
        lon,
        config.openMeteoKey,
      );
      return parseOpenMeteo(await this.logged('Open-Meteo', getJson(url)));
    });
    this.official = new SourceCache(60 * MINUTE, async (ibge) =>
      parseInmetForecast(
        await this.logged(
          'INMET previsão',
          getJson(`${config.inmetUrl}/previsao/${ibge}`),
        ),
        ibge,
      ),
    );
    this.inmet = new SourceCache(5 * MINUTE, async () => {
      const body = await this.logged(
        'INMET avisos',
        getJson(`${config.inmetUrl}/avisos/ativos`, 20_000),
      );
      const alerts = parseInmetAlerts(body, new Date().toISOString());
      await this.store.replace('INMET', alerts);
      return alerts.length;
    });
    this.idap = new SourceCache(10 * MINUTE, async () => {
      // O feed é grande (uns 12 MB) e demora alguns segundos.
      const xml = await this.logged('IDAP', getText(config.idapUrl, 45_000));
      const feed = parseIdapFeed(xml, new Date().toISOString());
      await this.store.merge(feed.alerts, feed.withdrawn);
      return feed.alerts.length;
    });
    this.cemaden = new SourceCache(10 * MINUTE, async () => {
      const body = await this.logged('Cemaden', getJson(config.cemadenUrl));
      const alerts = parseCemadenAlerts(body, new Date().toISOString());
      await this.store.replace('CEMADEN', alerts);
      return alerts.length;
    });
  }

  onModuleDestroy(): void {
    if (this.poll) clearInterval(this.poll);
  }

  search(query: string): Promise<Municipality[]> {
    return this.places.search(query).catch(() => {
      throw new ServiceUnavailableException(
        'A lista de municípios do IBGE está indisponível agora.',
      );
    });
  }

  /** De coordenadas aproximadas ou de um município escolhido. Nada é gravado. */
  async resolve(query: PlaceQuery): Promise<Place> {
    const hasPoint = query.lat != null && query.lon != null;
    if (!hasPoint && !query.ibge) {
      throw new BadRequestException('Informe a localização ou o município.');
    }
    let town: Municipality | null;
    try {
      town = query.ibge
        ? await this.places.municipality(query.ibge)
        : await this.places.locate(round(query.lat), round(query.lon));
    } catch (error) {
      this.logger.warn(`IBGE indisponível: ${error}`);
      throw new ServiceUnavailableException(
        'Não consegui identificar o município agora. Tente de novo.',
      );
    }
    if (!town) {
      throw new UnprocessableEntityException(
        'Por enquanto o clima funciona apenas para municípios do Brasil.',
      );
    }
    const point = hasPoint
      ? { lat: round(query.lat), lon: round(query.lon), approximate: false }
      : await this.places.seat(town);
    if (!point) {
      throw new ServiceUnavailableException(
        'Não consegui localizar essa cidade agora. Tente de novo.',
      );
    }
    return {
      ibge: town.ibge,
      name: town.name,
      uf: town.uf,
      lat: round(point.lat),
      lon: round(point.lon),
      source: query.source ?? (query.ibge ? 'manual' : 'gps'),
      approximate: point.approximate,
    };
  }

  async report(place: Place): Promise<WeatherReport> {
    this.startPolling();
    const [model, official, inmet, idap, cemaden] = await Promise.all([
      this.model.get(`${place.lat},${place.lon}`, 10_000),
      this.official.get(place.ibge, 7_000),
      this.inmet.get('all', 9_000),
      this.idap.get('all', 9_000),
      this.cemaden.get('all', 7_000),
    ]);
    const alerts = await this.withIssueTime(
      await this.store.forPlace(place, await this.places.polygons(place.ibge)),
    );
    const forecast: ModelForecast = model.value ?? {
      timezone: null,
      utcOffsetSeconds: -3 * 3600,
      current: null,
      hourly: [],
      daily: [],
    };

    return {
      place,
      ...forecast,
      official: official.value ?? [],
      alerts,
      advisories: advisoriesFor(forecast),
      sources: [
        source(
          'openmeteo',
          'Open-Meteo (modelo de previsão)',
          'https://open-meteo.com/',
          model,
        ),
        source(
          'inmet_forecast',
          'INMET - previsão por município',
          'https://portal.inmet.gov.br/',
          official,
        ),
        source(
          'inmet_alerts',
          'INMET - avisos meteorológicos',
          'https://avisos.inmet.gov.br/',
          inmet,
        ),
        source(
          'idap',
          'Defesa Civil - alertas à população (IDAP)',
          'https://www.gov.br/mdr/pt-br/assuntos/protecao-e-defesa-civil',
          idap,
        ),
        source(
          'cemaden',
          'Cemaden - monitoramento de risco',
          'https://painelalertas.cemaden.gov.br/',
          cemaden,
        ),
      ],
      generatedAt: new Date().toISOString(),
    };
  }

  private startPolling(): void {
    this.poll ??= setInterval(() => void this.idap.get('all'), IDAP_POLL_MS);
    this.poll.unref();
  }

  /** A hora de emissão do INMET vem do CAP de cada aviso, lido uma vez. */
  private async withIssueTime(
    alerts: OfficialAlert[],
  ): Promise<OfficialAlert[]> {
    return Promise.all(
      alerts.map(async (alert) => {
        if (alert.source !== 'INMET') return alert;
        const id = alert.url.split('/').pop();
        let sent = this.sentAt.get(id);
        if (!sent) {
          try {
            const url = `${this.config.inmetUrl}/avisos/rss/${id}`;
            sent = inmetSentAt(await getText(url, 4_000));
            if (this.sentAt.size > 500) this.sentAt.clear();
            if (sent) this.sentAt.set(id, sent);
          } catch {
            // Sem a hora de emissão, o aviso aparece do mesmo jeito.
          }
        }
        return { ...alert, issuedAt: sent ?? null };
      }),
    );
  }

  private async logged<T>(name: string, request: Promise<T>): Promise<T> {
    try {
      return await request;
    } catch (error) {
      this.logger.warn(`${name} indisponível: ${error}`);
      throw error;
    }
  }
}

function source(
  id: SourceStatus['id'],
  name: string,
  url: string,
  cached: Cached<unknown>,
): SourceStatus {
  return {
    id,
    name,
    url,
    ok: cached.ok,
    updatedAt: cached.updatedAt?.toISOString() ?? null,
  };
}
