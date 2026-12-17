import { XMLParser } from 'fast-xml-parser';
import { SourceAlert } from '../weather.types';

const SEVERITY: Record<string, [string, 1 | 2 | 3]> = {
  Extreme: ['Extrema', 3],
  Severe: ['Severa', 3],
  Moderate: ['Moderada', 2],
  Minor: ['Baixa', 1],
  Unknown: ['Não informada', 2],
};

const parser = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  parseTagValue: false,
  isArray: (name) =>
    ['entry', 'info', 'area', 'polygon', 'geocode'].includes(name),
});

const text = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number'
    ? String(value).trim()
    : '';

/** "lat,lon lat,lon ..." -> [[lon, lat], ...] */
function ring(value: string): number[][] {
  return text(value)
    .split(/\s+/)
    .map((pair) => pair.split(',').map(Number))
    .filter(([lat, lon]) => Number.isFinite(lat) && Number.isFinite(lon))
    .map(([lat, lon]) => [lon, lat]);
}

export interface IdapFeed {
  alerts: SourceAlert[];
  /** Alertas que um cancelamento ou uma atualização tirou de circulação. */
  withdrawn: string[];
}

/** Feed Atom do IDAP com um CAP 1.2 por entrada. */
export function parseIdapFeed(xml: string, checkedAt: string): IdapFeed {
  const feed = parser.parse(xml)?.feed;
  if (!feed) throw new Error('Resposta do IDAP em formato desconhecido');

  const alerts: SourceAlert[] = [];
  const withdrawn: string[] = [];
  for (const entry of feed.entry ?? []) {
    const alert = entry.content?.alert;
    if (!alert || alert.status !== 'Actual' || alert.scope !== 'Public')
      continue;

    if (alert.msgType === 'Cancel' || alert.msgType === 'Update') {
      // "remetente,identificador,envio" separados por espaço.
      for (const reference of text(alert.references).split(/\s+/)) {
        const identifier = reference.split(',')[1];
        if (identifier) withdrawn.push(`idap:${identifier}`);
      }
      if (alert.msgType === 'Cancel') continue;
    }

    const info = alert.info?.[0];
    if (!info) continue;
    const areas: any[] = info.area ?? [];
    const [severity, emphasis] = SEVERITY[info.severity] ?? SEVERITY.Unknown;
    alerts.push({
      id: `idap:${text(alert.identifier)}`,
      source: 'DEFESA_CIVIL',
      kind: 'civil_defense_alert',
      issuer: text(info.senderName) || 'Defesa Civil',
      event: text(info.event),
      severity,
      emphasis,
      issuedAt: text(alert.sent) || null,
      startsAt: text(info.onset) || text(alert.sent) || null,
      endsAt: text(info.expires) || null,
      description: text(info.description) || text(info.headline),
      instructions: text(info.instruction) ? [text(info.instruction)] : [],
      area: areas
        .map((a) => text(a.areaDesc))
        .filter(Boolean)
        .join(', '),
      url:
        text(info.web) ||
        'https://www.gov.br/mdr/pt-br/assuntos/protecao-e-defesa-civil',
      ibgeCodes: areas.flatMap((a): string[] =>
        ((a.geocode ?? []) as any[])
          .filter((g: any) => g.valueName === 'IBGE')
          .map((g: any): string => text(g.value)),
      ),
      polygons: areas.flatMap((a): number[][][] =>
        ((a.polygon ?? []) as unknown[])
          .map(ring)
          .filter((r: number[][]) => r.length >= 3),
      ),
      checkedAt,
    });
  }
  return { alerts, withdrawn };
}
