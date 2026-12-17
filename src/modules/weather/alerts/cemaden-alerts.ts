import { SourceAlert } from '../weather.types';

const EMPHASIS: Record<string, 1 | 2 | 3> = {
  Moderado: 1,
  Alto: 2,
  'Muito Alto': 3,
};

/** O painel informa "atualizado" em UTC; tratamos a abertura igual. */
const utc = (value: string | null | undefined): string | null => {
  const match = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})/.exec(value ?? '');
  return match ? `${match[1]}T${match[2]}Z` : null;
};

/** Riscos abertos no painel do Cemaden, um por município. */
export function parseCemadenAlerts(
  body: any,
  checkedAt: string,
): SourceAlert[] {
  if (!Array.isArray(body?.alertas)) {
    throw new Error('Resposta do Cemaden em formato desconhecido');
  }
  return (body.alertas as any[])
    .filter((item: any) => item.status === 1 && item.nivel in EMPHASIS)
    .map((item: any): SourceAlert => {
      // "Risco Hidrológico - Moderado" repete o nível no nome.
      const event = String(item.evento).replace(/\s*-\s*[^-]+$/, '');
      return {
        id: `cemaden:${item.cod_alerta}`,
        source: 'CEMADEN',
        kind: 'risk_monitoring',
        issuer: 'Cemaden - Centro de Monitoramento de Desastres Naturais',
        event,
        severity: item.nivel,
        emphasis: EMPHASIS[item.nivel],
        issuedAt: utc(item.datahoracriacao),
        startsAt: utc(item.datahoracriacao),
        endsAt: null,
        description:
          `O Cemaden registra risco de nível ${String(item.nivel).toLowerCase()} ` +
          `(${event.toLowerCase()}) no município. É monitoramento de risco, ` +
          'não um alerta à população.',
        instructions: [],
        area: `${item.municipio} - ${item.uf}`,
        url: 'https://painelalertas.cemaden.gov.br/',
        ibgeCodes: [String(item.codibge)],
        polygons: [],
        checkedAt,
      };
    });
}
