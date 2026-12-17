import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { areasOverlap, inRing, Ring } from '../geo/geometry';
import {
  AlertSource,
  OfficialAlert,
  Place,
  SourceAlert,
} from '../weather.types';

/** Sem data de término, um registro não confirmado vence depois disto. */
const UNCONFIRMED_MS = 6 * 60 * 60 * 1000;

/**
 * Guarda os avisos até vencerem, mesmo que a consulta seguinte falhe. Fica em
 * disco porque o feed da Defesa Civil só mostra as últimas horas.
 */
export class AlertStore {
  private alerts = new Map<string, SourceAlert>();
  private loaded: Promise<void> | null = null;

  constructor(
    private readonly path: string | null,
    private readonly now: () => number = Date.now,
  ) {}

  /** INMET e Cemaden mandam a lista completa: o que sumiu foi encerrado. */
  async replace(source: AlertSource, alerts: SourceAlert[]): Promise<void> {
    await this.load();
    for (const [id, alert] of this.alerts) {
      if (alert.source === source) this.alerts.delete(id);
    }
    for (const alert of alerts) this.alerts.set(alert.id, alert);
    await this.save();
  }

  /** O IDAP manda só o recente: junta, atualiza e retira o cancelado. */
  async merge(alerts: SourceAlert[], withdrawn: string[] = []): Promise<void> {
    await this.load();
    for (const alert of alerts) this.alerts.set(alert.id, alert);
    for (const id of withdrawn) this.alerts.delete(id);
    await this.save();
  }

  async all(): Promise<SourceAlert[]> {
    await this.load();
    return [...this.alerts.values()].filter((alert) => this.active(alert));
  }

  /** Os avisos que valem para o lugar, os mais graves primeiro. */
  async forPlace(place: Place, territory: Ring[][]): Promise<OfficialAlert[]> {
    const found: OfficialAlert[] = [];
    for (const alert of await this.all()) {
      const { ibgeCodes, polygons, ...rest } = alert;
      // Quando a fonte lista os municípios, o desenho de um vizinho costuma
      // encostar na divisa: a sobreposição só vale para aviso sem lista.
      const match = ibgeCodes.includes(place.ibge)
        ? 'municipality'
        : polygons.some((r) => inRing(place.lon, place.lat, r))
          ? 'point'
          : ibgeCodes.length === 0 && areasOverlap(polygons, territory)
            ? 'partial'
            : null;
      if (match) found.push({ ...rest, match });
    }
    return dedupe(found).sort(
      (a, b) =>
        b.emphasis - a.emphasis ||
        time(a.startsAt) - time(b.startsAt) ||
        a.id.localeCompare(b.id),
    );
  }

  private active(alert: SourceAlert): boolean {
    if (alert.endsAt) return time(alert.endsAt) > this.now();
    return this.now() - time(alert.checkedAt) < UNCONFIRMED_MS;
  }

  private load(): Promise<void> {
    this.loaded ??= (async () => {
      if (!this.path) return;
      try {
        for (const alert of JSON.parse(await readFile(this.path, 'utf8'))) {
          this.alerts.set(alert.id, alert);
        }
      } catch {
        // Primeira vez, ou arquivo estragado: começa vazio.
      }
    })();
    return this.loaded;
  }

  private async save(): Promise<void> {
    for (const [id, alert] of this.alerts) {
      if (!this.active(alert)) this.alerts.delete(id);
    }
    if (!this.path) return;
    try {
      await mkdir(dirname(this.path), { recursive: true });
      await writeFile(
        `${this.path}.tmp`,
        JSON.stringify([...this.alerts.values()]),
      );
      await rename(`${this.path}.tmp`, this.path);
    } catch {
      // Sem disco, os avisos continuam na memória.
    }
  }
}

const time = (value: string | null): number => (value ? Date.parse(value) : 0);

/** O mesmo aviso reenviado: fica o emitido por último. */
function dedupe(alerts: OfficialAlert[]): OfficialAlert[] {
  const unique = new Map<string, OfficialAlert>();
  for (const alert of alerts) {
    const key = [
      alert.source,
      alert.issuer,
      alert.event,
      alert.severity,
      alert.startsAt,
      alert.endsAt,
      alert.description,
      alert.area,
    ].join('|');
    const previous = unique.get(key);
    if (!previous || time(alert.issuedAt) >= time(previous.issuedAt)) {
      unique.set(key, alert);
    }
  }
  return [...unique.values()];
}
