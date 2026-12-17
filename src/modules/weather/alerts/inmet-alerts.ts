import { SourceAlert } from '../weather.types';

const EMPHASIS: Record<string, 1 | 2 | 3> = {
  'Perigo Potencial': 1,
  Perigo: 2,
  'Grande Perigo': 3,
};

/** O INMET publica os horários em Brasília. */
const brasilia = (value: string | null | undefined): string | null => {
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/.exec(value ?? '');
  return match ? `${match[1]}T${match[2]}:00-03:00` : null;
};

const list = (value: unknown): string[] =>
  (Array.isArray(value) ? value : value ? [value] : [])
    .map((item) => String(item).trim())
    .filter(Boolean);

/** Avisos vigentes e futuros, na última sequência de cada um. */
export function parseInmetAlerts(body: any, checkedAt: string): SourceAlert[] {
  if (!Array.isArray(body?.hoje) || !Array.isArray(body?.futuro)) {
    throw new Error('Resposta do INMET em formato desconhecido');
  }
  const latest = new Map<number, any>();
  for (const item of [...body.hoje, ...body.futuro]) {
    const previous = latest.get(item.id_aviso ?? item.id);
    if (!previous || (item.id_sequencia ?? 0) >= (previous.id_sequencia ?? 0)) {
      latest.set(item.id_aviso ?? item.id, item);
    }
  }
  return [...latest.entries()]
    .filter(([, item]) => !item.encerrado)
    .map(([key, item]) => ({
      id: `inmet:${key}`,
      source: 'INMET' as const,
      kind: 'meteorological_warning' as const,
      issuer: 'INMET - Instituto Nacional de Meteorologia',
      event: item.descricao,
      severity: item.severidade,
      emphasis: EMPHASIS[item.severidade] ?? 2,
      issuedAt: null,
      startsAt: brasilia(item.inicio),
      endsAt: brasilia(item.fim),
      description: list(item.riscos).join('\n'),
      instructions: list(item.instrucoes),
      area: list(item.estados)
        .join(', ')
        .replace(/,(?=\S)/g, ', '),
      url: `https://avisos.inmet.gov.br/${item.id}`,
      ibgeCodes: String(item.geocodes ?? '')
        .split(',')
        .map((code) => code.trim())
        .filter(Boolean),
      polygons: [],
      checkedAt,
    }));
}

/** Hora de emissão, que só o arquivo CAP de cada aviso traz. */
export function inmetSentAt(xml: string): string | null {
  return /<(?:cap:)?sent>([^<]+)</.exec(xml)?.[1] ?? null;
}
