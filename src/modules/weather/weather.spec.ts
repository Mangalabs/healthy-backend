/**
 * Dados FICTÍCIOS no formato de cada fonte; nenhum é um aviso real. A rede é
 * trocada por um `fetch` falso.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { advisoriesFor } from './advisories';
import { AlertStore } from './alerts/alert-store';
import { parseCemadenAlerts } from './alerts/cemaden-alerts';
import { parseIdapFeed } from './alerts/idap-alerts';
import { parseInmetAlerts } from './alerts/inmet-alerts';
import { SourceCache } from './cache';
import { PlacesService } from './geo/places.service';
import { parseInmetForecast } from './providers/inmet-forecast';
import { describeSky, parseOpenMeteo } from './providers/open-meteo';
import { WeatherConfig } from './weather.config';
import { WeatherService } from './weather.service';
import { Place, SourceAlert } from './weather.types';

const NOW = Date.parse('2026-12-16T12:00:00-03:00');
const AT = new Date(NOW).toISOString();

/** Dois municípios quadrados e vizinhos, dividindo a longitude -48. */
const square = (west: number, east: number) => [
  [
    [west, -2],
    [east, -2],
    [east, -1],
    [west, -1],
    [west, -2],
  ],
];
const MESH = {
  features: [
    {
      properties: { codarea: '1501402' },
      geometry: { type: 'Polygon', coordinates: square(-49, -48) },
    },
    {
      properties: { codarea: '1500800' },
      geometry: { type: 'Polygon', coordinates: square(-48, -47) },
    },
  ],
};
const TOWNS = [
  {
    'municipio-id': 1501402,
    'municipio-nome': 'Belém',
    'UF-sigla': 'PA',
    'UF-nome': 'Pará',
  },
  {
    'municipio-id': 1500800,
    'municipio-nome': 'Ananindeua',
    'UF-sigla': 'PA',
    'UF-nome': 'Pará',
  },
];

const PLACE: Place = {
  ibge: '1501402',
  name: 'Belém',
  uf: 'PA',
  lat: -1.46,
  lon: -48.49,
  source: 'gps',
  approximate: false,
};

const inmetItem = (extra: object = {}) => ({
  id: 10,
  id_aviso: 1,
  id_sequencia: 1,
  severidade: 'Perigo',
  descricao: 'Chuvas Intensas',
  inicio: '2026-12-16 10:00',
  fim: '2026-12-17 10:00',
  riscos: ['Risco fictício.'],
  instrucoes: ['Instrução um. ', 'Instrução dois.'],
  geocodes: '1501402,1500800',
  estados: 'Pará,Amapá',
  encerrado: false,
  ...extra,
});

const capEntry = (o: {
  id: string;
  type?: string;
  severity?: string;
  codes?: string[];
  polygon?: string;
  expires?: string;
  refs?: string;
  area?: string;
}) => `<entry><content type="text/xml"><alert xmlns="urn:oasis:names:tc:emergency:cap:1.2">
<identifier>${o.id}</identifier><sent>2026-12-16T09:00:00-03:00</sent>
<status>Actual</status><msgType>${o.type ?? 'Alert'}</msgType><scope>Public</scope>
${o.refs ? `<references>x,${o.refs},2026-12-16T09:00:00-03:00</references>` : ''}
<info><event>ALAGAMENTOS</event><severity>${o.severity ?? 'Severe'}</severity>
<expires>${o.expires ?? '2026-12-16T20:00:00-03:00'}</expires>
<senderName>Defesa Civil fictícia</senderName><headline>Título</headline>
<description>Descrição fictícia ${o.id}</description><instruction>Saia de áreas baixas.</instruction>
<area><areaDesc>${o.area ?? 'Belém/PA'}</areaDesc>
<polygon>${o.polygon ?? '-1.9,-48.9 -1.9,-48.8 -1.8,-48.8 -1.9,-48.9'}</polygon>
${(o.codes ?? []).map((c) => `<geocode><valueName>IBGE</valueName><value>${c}</value></geocode>`).join('')}
</area></info></alert></content></entry>`;

const atom = (...entries: string[]) =>
  `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">${entries.join('')}</feed>`;

const openMeteoBody = (current: object = {}) => ({
  utc_offset_seconds: -10800,
  timezone: 'America/Belem',
  current: {
    time: '2026-12-16T12:00',
    temperature_2m: 31,
    apparent_temperature: 40,
    relative_humidity_2m: 25,
    precipitation: 0,
    weather_code: 2,
    wind_speed_10m: 10,
    wind_gusts_10m: 20,
    wind_direction_10m: 90,
    uv_index: 8,
    ...current,
  },
  hourly: {
    time: ['2026-12-16T13:00'],
    temperature_2m: [32],
    precipitation_probability: [70],
    weather_code: [95],
  },
  daily: {
    time: ['2026-12-16'],
    weather_code: [65],
    temperature_2m_max: [34],
    temperature_2m_min: [25],
    precipitation_sum: [42],
    precipitation_probability_max: [90],
    sunrise: ['2026-12-16T06:03'],
    sunset: ['2026-12-16T18:15'],
  },
});

describe('fontes', () => {
  it('Open-Meteo: condição, fuso e critérios do app', () => {
    const model = parseOpenMeteo(openMeteoBody());
    expect(model.current).toMatchObject({
      label: 'Parcialmente nublado',
      sky: 'partly_cloudy',
      rain: 'none',
      observedAt: '2026-12-16T12:00:00-03:00',
      hot: true,
      dryAir: true,
      cold: false,
      windy: false,
    });
    expect(model.hourly[0]).toMatchObject({
      thunder: true,
      label: 'Trovoadas',
    });
    expect(model.daily[0].sunset).toBe('2026-12-16T18:15:00-03:00');
    expect(advisoriesFor(model).map((a) => a.kind)).toEqual([
      'heavy_rain',
      'heat',
      'dry_air',
    ]);
  });

  it('separa trovoada de tempestade e marca chuva já caindo', () => {
    expect(describeSky(95, 20).storm).toBe(false);
    expect(describeSky(95, 70)).toMatchObject({
      storm: true,
      label: 'Tempestade',
    });
    const wet = parseOpenMeteo(
      openMeteoBody({ weather_code: 3, precipitation: 0.6 }),
    );
    expect(wet.current).toMatchObject({ rain: 'light', label: 'Chuva fraca' });
  });

  it('não inventa valor que a fonte não mandou', () => {
    const model = parseOpenMeteo(
      openMeteoBody({ uv_index: undefined, apparent_temperature: null }),
    );
    expect(model.current.uvIndex).toBeNull();
    expect(model.current.apparentTemperature).toBeNull();
    expect(model.current.hot).toBe(false);
  });

  it('previsão do INMET: períodos nos primeiros dias, bloco único depois', () => {
    const days = parseInmetForecast(
      {
        '1501402': {
          '16/12/2026': {
            manha: { resumo: 'Muitas nuvens', temp_max: 35, temp_min: 25 },
            tarde: {},
            noite: {},
          },
          '18/12/2026': { resumo: 'Chuva isolada', temp_max: 34, temp_min: 24 },
        },
      },
      '1501402',
    );
    expect(days[0]).toMatchObject({ date: '2026-12-16' });
    expect(days[0].periods.map((p) => p.period)).toEqual([
      'manha',
      'tarde',
      'noite',
    ]);
    expect(days[1].periods).toEqual([
      expect.objectContaining({ period: 'dia', summary: 'Chuva isolada' }),
    ]);
  });

  it('avisos do INMET: nível original, Brasília, última sequência, sem encerrados', () => {
    const alerts = parseInmetAlerts(
      {
        hoje: [
          inmetItem(),
          inmetItem({ id: 11, id_sequencia: 2, severidade: 'Grande Perigo' }),
        ],
        futuro: [inmetItem({ id: 12, id_aviso: 2, encerrado: true })],
      },
      AT,
    );
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      id: 'inmet:1',
      severity: 'Grande Perigo',
      emphasis: 3,
      startsAt: '2026-12-16T10:00:00-03:00',
      endsAt: '2026-12-17T10:00:00-03:00',
      instructions: ['Instrução um.', 'Instrução dois.'],
      ibgeCodes: ['1501402', '1500800'],
      area: 'Pará, Amapá',
      url: 'https://avisos.inmet.gov.br/11',
    });
    expect(() => parseInmetAlerts({ erro: true }, AT)).toThrow();
  });

  it('Defesa Civil: severidade, códigos, desenho e cancelamento', () => {
    const feed = parseIdapFeed(
      atom(
        capEntry({ id: 'a', codes: ['1501402'] }),
        capEntry({ id: 'b', type: 'Cancel', refs: 'a' }),
        capEntry({ id: 'c', severity: 'Extreme' }),
      ),
      AT,
    );
    expect(feed.withdrawn).toEqual(['idap:a']);
    expect(feed.alerts.map((a) => [a.id, a.severity, a.emphasis])).toEqual([
      ['idap:a', 'Severa', 3],
      ['idap:c', 'Extrema', 3],
    ]);
    expect(feed.alerts[0].ibgeCodes).toEqual(['1501402']);
    expect(feed.alerts[0].polygons[0][0]).toEqual([-48.9, -1.9]);
    expect(() => parseIdapFeed('<html/>', AT)).toThrow();
  });

  it('Cemaden: só riscos abertos, com o nível dele', () => {
    const alerts = parseCemadenAlerts(
      {
        alertas: [
          {
            cod_alerta: 1,
            status: 1,
            nivel: 'Alto',
            evento: 'Risco Hidrológico - Alto',
            codibge: 1501402,
            municipio: 'BELEM',
            uf: 'PA',
            datahoracriacao: '2026-12-16 10:00:00.000',
          },
          {
            cod_alerta: 2,
            status: 1,
            nivel: 'Cessar',
            evento: 'x',
            codibge: 1501402,
          },
          {
            cod_alerta: 3,
            status: 0,
            nivel: 'Alto',
            evento: 'x',
            codibge: 1501402,
          },
        ],
      },
      AT,
    );
    expect(alerts).toEqual([
      expect.objectContaining({
        id: 'cemaden:1',
        event: 'Risco Hidrológico',
        severity: 'Alto',
        kind: 'risk_monitoring',
        issuedAt: '2026-12-16T10:00:00Z',
      }),
    ]);
  });
});

describe('avisos guardados', () => {
  let dir: string;
  let now: number;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'clima-'));
    now = NOW;
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const store = () => new AlertStore(join(dir, 'alertas.json'), () => now);
  const idap = (...entries: string[]) => parseIdapFeed(atom(...entries), AT);
  const territory = [square(-49, -48)];

  it('mantém o alerta que saiu do feed, até vencer, mesmo reiniciando', async () => {
    const first = idap(capEntry({ id: 'a', codes: ['1501402'] }));
    await store().merge(first.alerts);
    const again = store();
    await again.merge([]);
    expect(await again.forPlace(PLACE, territory)).toHaveLength(1);
    now = Date.parse('2026-12-16T20:00:01-03:00');
    expect(await again.forPlace(PLACE, territory)).toEqual([]);
  });

  it('retira o cancelado e troca a lista do INMET inteira', async () => {
    const alerts = store();
    await alerts.merge(idap(capEntry({ id: 'a', codes: ['1501402'] })).alerts);
    await alerts.replace(
      'INMET',
      parseInmetAlerts({ hoje: [inmetItem()], futuro: [] }, AT),
    );
    expect(await alerts.all()).toHaveLength(2);
    await alerts.merge([], ['idap:a']);
    await alerts.replace('INMET', []);
    expect(await alerts.all()).toEqual([]);
  });

  it('diz como o aviso atinge o lugar, sem pegar o do vizinho pela divisa', async () => {
    // Desenho que encosta na divisa dos dois municípios.
    const border =
      '-1.6,-48.001 -1.6,-47.9 -1.4,-47.9 -1.4,-48.001 -1.6,-48.001';
    const alerts = store();
    await alerts.merge(
      idap(
        capEntry({ id: 'codigo', codes: ['1501402'], severity: 'Moderate' }),
        capEntry({
          id: 'ponto',
          polygon: '-1.5,-48.6 -1.5,-48.4 -1.4,-48.4 -1.4,-48.6 -1.5,-48.6',
          severity: 'Minor',
        }),
        capEntry({
          id: 'parte',
          polygon: '-1.9,-48.9 -1.9,-48.8 -1.8,-48.8 -1.9,-48.9',
        }),
        capEntry({
          id: 'vizinho',
          codes: ['1500800'],
          polygon: border,
          area: 'Ananindeua/PA',
        }),
        capEntry({ id: 'longe', polygon: '-5,-40 -5,-39 -4,-39 -5,-40' }),
      ).alerts,
    );
    const found = await alerts.forPlace(PLACE, territory);
    expect(found.map((a) => [a.id, a.match])).toEqual([
      ['idap:parte', 'partial'],
      ['idap:codigo', 'municipality'],
      ['idap:ponto', 'point'],
    ]);
    expect(found[0]).not.toHaveProperty('polygons');
  });

  it('não repete o mesmo aviso reenviado', async () => {
    const [alert] = idap(capEntry({ id: 'a', codes: ['1501402'] })).alerts;
    const alerts = store();
    await alerts.merge([alert, { ...alert, id: 'idap:a2' } as SourceAlert]);
    expect(await alerts.forPlace(PLACE, territory)).toHaveLength(1);
  });

  it('sem data de término, some se ficar muito tempo sem confirmar', async () => {
    const alerts = store();
    await alerts.replace(
      'CEMADEN',
      parseCemadenAlerts(
        {
          alertas: [
            {
              cod_alerta: 1,
              status: 1,
              nivel: 'Alto',
              evento: 'x - Alto',
              codibge: 1501402,
            },
          ],
        },
        AT,
      ),
    );
    expect(await alerts.all()).toHaveLength(1);
    now += 7 * 60 * 60 * 1000;
    expect(await alerts.all()).toEqual([]);
  });
});

describe('cache', () => {
  it('devolve o último valor quando a fonte falha, sem dizer que está em dia', async () => {
    let now = NOW;
    let fail = false;
    const load = jest.fn(async () => {
      if (fail) throw new Error('fora do ar');
      return 'ok';
    });
    const cache = new SourceCache(1000, load, () => now);
    expect(await cache.get('k')).toMatchObject({ value: 'ok', ok: true });
    await cache.get('k');
    expect(load).toHaveBeenCalledTimes(1);
    fail = true;
    now += 2000;
    expect(await cache.get('k')).toMatchObject({
      value: 'ok',
      ok: false,
      updatedAt: new Date(NOW),
    });
    // Não insiste logo em seguida.
    await cache.get('k');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('pedidos ao mesmo tempo viram um só', async () => {
    const load = jest.fn(async () => 1);
    const cache = new SourceCache(1000, load);
    await Promise.all([cache.get('k'), cache.get('k')]);
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe('município e relatório', () => {
  let dir: string;
  let down: Set<string>;
  let service: WeatherService;
  let places: PlacesService;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'clima-'));
    await writeFile(join(dir, 'malha.json'), JSON.stringify(MESH));
    await writeFile(join(dir, 'municipios.json'), JSON.stringify(TOWNS));
    down = new Set();
    jest.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      const route: [string, () => string][] = [
        [
          'geocoding',
          () =>
            JSON.stringify({
              results: [
                {
                  name: 'Belém',
                  admin1: 'Pará',
                  admin2: 'Belém',
                  latitude: -1.456,
                  longitude: -48.504,
                },
              ],
            }),
        ],
        ['open-meteo', () => JSON.stringify(openMeteoBody())],
        [
          '/previsao/',
          () =>
            JSON.stringify({
              '1501402': { '16/12/2026': { resumo: 'Sol', temp_max: 33 } },
            }),
        ],
        [
          '/avisos/ativos',
          () =>
            JSON.stringify({
              hoje: [inmetItem({ fim: '2099-01-01 00:00' })],
              futuro: [],
            }),
        ],
        [
          '/avisos/rss/',
          () => '<alert><sent>2026-12-16T09:00:00-03:00</sent></alert>',
        ],
        [
          'idapfile',
          () =>
            atom(
              capEntry({
                id: 'a',
                codes: ['1501402'],
                expires: '2099-01-01T00:00:00-03:00',
              }),
            ),
        ],
        ['cemaden', () => JSON.stringify({ alertas: [] })],
      ];
      const found = route.find(([part]) => url.includes(part));
      if (!found || down.has(found[0]))
        return new Response('', { status: 503 });
      return new Response(found[1]());
    });
    const config = new WeatherConfig({
      get: (name: string) => (name === 'WEATHER_CACHE_DIR' ? dir : undefined),
    } as any);
    places = new PlacesService(config);
    service = new WeatherService(config, places);
  });
  afterEach(async () => {
    service.onModuleDestroy();
    jest.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  it('acha o município pelo ponto e pelo nome', async () => {
    expect((await places.locate(-1.46, -48.49)).name).toBe('Belém');
    // Um pouco fora do contorno (litoral simplificado), perto de um vértice.
    expect((await places.locate(-2.02, -48.99)).name).toBe('Belém');
    expect(await places.locate(48.85, 2.35)).toBeNull();
    expect((await places.search('BELEM')).map((m) => m.ibge)).toEqual([
      '1501402',
    ]);
  });

  it('cidade escolhida usa a sede; fora do Brasil é recusado', async () => {
    expect(await service.resolve({ ibge: '1501402' })).toMatchObject({
      source: 'manual',
      lat: -1.46,
      lon: -48.5,
    });
    await expect(service.resolve({ lat: 48.85, lon: 2.35 })).rejects.toThrow(
      'Brasil',
    );
    await expect(service.resolve({})).rejects.toThrow('município');
  });

  it('arredonda as coordenadas antes de usar', async () => {
    expect(
      await service.resolve({ lat: -1.455789, lon: -48.490123 }),
    ).toMatchObject({ lat: -1.46, lon: -48.49, source: 'gps' });
  });

  it('junta as fontes e marca a origem de cada aviso', async () => {
    const report = await service.report(PLACE);
    expect(report.current.temperature).toBe(31);
    expect(report.official[0].periods[0].summary).toBe('Sol');
    expect(report.alerts.map((a) => [a.source, a.issuedAt])).toEqual([
      ['DEFESA_CIVIL', '2026-12-16T09:00:00-03:00'],
      ['INMET', '2026-12-16T09:00:00-03:00'],
    ]);
    expect(report.sources.every((s) => s.ok)).toBe(true);
  });

  it('com tudo fora do ar, não inventa tempo nem alerta', async () => {
    for (const part of [
      'open-meteo',
      '/previsao/',
      '/avisos/ativos',
      'idapfile',
      'cemaden',
    ])
      down.add(part);
    const report = await service.report(PLACE);
    expect(report.current).toBeNull();
    expect(report.hourly).toEqual([]);
    expect(report.official).toEqual([]);
    expect(report.alerts).toEqual([]);
    expect(report.sources.map((s) => [s.ok, s.updatedAt])).toEqual(
      Array(5).fill([false, null]),
    );
  });
});
