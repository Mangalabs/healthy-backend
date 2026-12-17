import { Injectable, Logger } from '@nestjs/common';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getJson, getText } from '../http';
import { WeatherConfig } from '../weather.config';
import { boxOf, Box, inBox, inPolygons, Ring } from './geometry';

export interface Municipality {
  ibge: string;
  name: string;
  uf: string;
  stateName: string;
}

interface Territory {
  ibge: string;
  box: Box;
  polygons: Ring[][];
}

/** A malha muda raramente; relida uma vez por mês. */
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** Até onde um ponto fora de todos os contornos ainda vale (litoral): ~5 km. */
const COAST_TOLERANCE = 0.05;

export const plain = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim();

/** Municípios do IBGE: nomes, contornos e onde fica cada sede. */
@Injectable()
export class PlacesService {
  private readonly logger = new Logger(PlacesService.name);
  private names: Promise<Map<string, Municipality>> | null = null;
  private mesh: Promise<Territory[]> | null = null;
  private readonly seats = new Map<
    string,
    { lat: number; lon: number; approximate: boolean }
  >();

  constructor(private readonly config: WeatherConfig) {}

  async municipality(ibge: string): Promise<Municipality | null> {
    return (await this.loadNames()).get(ibge) ?? null;
  }

  async search(query: string, limit = 20): Promise<Municipality[]> {
    const wanted = plain(query);
    if (wanted.length < 2) return [];
    const starts: Municipality[] = [];
    const contains: Municipality[] = [];
    for (const item of (await this.loadNames()).values()) {
      const name = plain(item.name);
      if (name.startsWith(wanted)) starts.push(item);
      else if (name.includes(wanted)) contains.push(item);
    }
    const byName = (a: Municipality, b: Municipality) =>
      a.name.localeCompare(b.name, 'pt-BR') || a.uf.localeCompare(b.uf);
    return [...starts.sort(byName), ...contains.sort(byName)].slice(0, limit);
  }

  /** Município que contém o ponto; null fora do Brasil. */
  async locate(lat: number, lon: number): Promise<Municipality | null> {
    const mesh = await this.loadMesh();
    let found = mesh.find(
      (t) => inBox(lon, lat, t.box) && inPolygons(lon, lat, t.polygons),
    );
    if (!found) {
      let best = COAST_TOLERANCE ** 2;
      for (const t of mesh) {
        const [minLon, minLat, maxLon, maxLat] = t.box;
        const near: Box = [
          minLon - COAST_TOLERANCE,
          minLat - COAST_TOLERANCE,
          maxLon + COAST_TOLERANCE,
          maxLat + COAST_TOLERANCE,
        ];
        if (!inBox(lon, lat, near)) continue;
        for (const polygon of t.polygons) {
          for (const [x, y] of polygon[0]) {
            const distance = (x - lon) ** 2 + (y - lat) ** 2;
            if (distance < best) {
              best = distance;
              found = t;
            }
          }
        }
      }
    }
    return found ? this.municipality(found.ibge) : null;
  }

  async polygons(ibge: string): Promise<Ring[][]> {
    try {
      const mesh = await this.loadMesh();
      return mesh.find((t) => t.ibge === ibge)?.polygons ?? [];
    } catch {
      return [];
    }
  }

  /** Coordenadas da cidade sede, para quem escolhe o município à mão. */
  async seat(
    town: Municipality,
  ): Promise<{ lat: number; lon: number; approximate: boolean } | null> {
    const known = this.seats.get(town.ibge);
    if (known) return known;
    try {
      const url =
        `${this.config.geocodingUrl}/v1/search?countryCode=BR&language=pt` +
        `&count=20&name=${encodeURIComponent(town.name)}`;
      const { results = [] } = await getJson<{ results?: any[] }>(url);
      const match = results.find(
        (r) =>
          plain(r.admin1 ?? '') === plain(town.stateName) &&
          (plain(r.admin2 ?? '') === plain(town.name) ||
            plain(r.name) === plain(town.name)),
      );
      if (match) {
        const seat = {
          lat: match.latitude,
          lon: match.longitude,
          approximate: false,
        };
        this.seats.set(town.ibge, seat);
        return seat;
      }
    } catch (error) {
      this.logger.warn(`Sede de ${town.ibge} indisponível: ${error}`);
    }
    // Sem a sede, o centro do território (longe da cidade em municípios grandes).
    const [first] = await this.polygons(town.ibge);
    if (!first) return null;
    const [minLon, minLat, maxLon, maxLat] = boxOf([first[0]]);
    return {
      lat: (minLat + maxLat) / 2,
      lon: (minLon + maxLon) / 2,
      approximate: true,
    };
  }

  private loadNames(): Promise<Map<string, Municipality>> {
    this.names ??= this.file(
      'municipios.json',
      `${this.config.ibgeUrl}/api/v1/localidades/municipios?view=nivelado`,
    )
      .then((text) => {
        const map = new Map<string, Municipality>();
        for (const row of JSON.parse(text)) {
          const ibge = String(row['municipio-id']);
          map.set(ibge, {
            ibge,
            name: row['municipio-nome'],
            uf: row['UF-sigla'],
            stateName: row['UF-nome'],
          });
        }
        return map;
      })
      .catch((error) => {
        this.names = null;
        throw error;
      });
    return this.names;
  }

  private loadMesh(): Promise<Territory[]> {
    this.mesh ??= this.file(
      'malha.json',
      `${this.config.ibgeUrl}/api/v4/malhas/paises/BR` +
        '?formato=application/vnd.geo%2Bjson&intrarregiao=municipio&qualidade=intermediaria',
    )
      .then((text) =>
        (JSON.parse(text).features as any[]).map((feature): Territory => {
          const { type, coordinates } = feature.geometry;
          const polygons: Ring[][] =
            type === 'Polygon' ? [coordinates] : coordinates;
          return {
            ibge: String(feature.properties.codarea),
            box: boxOf(polygons.map((p) => p[0])),
            polygons,
          };
        }),
      )
      .catch((error) => {
        this.mesh = null;
        throw error;
      });
    return this.mesh;
  }

  /** Arquivo do IBGE guardado em disco; o antigo vale se a rede falhar. */
  private async file(name: string, url: string): Promise<string> {
    const path = join(this.config.cacheDir, name);
    const age = await stat(path).then(
      (info) => Date.now() - info.mtimeMs,
      () => null,
    );
    if (age !== null && age < MAX_AGE_MS) return readFile(path, 'utf8');
    try {
      const text = await getText(url, 60_000);
      JSON.parse(text);
      await mkdir(this.config.cacheDir, { recursive: true });
      await writeFile(`${path}.tmp`, text);
      await rename(`${path}.tmp`, path);
      return text;
    } catch (error) {
      if (age !== null) return readFile(path, 'utf8');
      throw error;
    }
  }
}
