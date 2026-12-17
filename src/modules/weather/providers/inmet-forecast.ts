import { OfficialDay, OfficialPeriod } from '../weather.types';

const num = (value: unknown): number | null => {
  const parsed = typeof value === 'string' ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) && value !== ''
    ? parsed
    : null;
};

function period(name: OfficialPeriod['period'], raw: any): OfficialPeriod {
  const wind = [raw.dir_vento, raw.int_vento].filter(Boolean).join(', ');
  return {
    period: name,
    summary: String(raw.resumo ?? '').trim(),
    min: num(raw.temp_min),
    max: num(raw.temp_max),
    humidityMin: num(raw.umidade_min),
    humidityMax: num(raw.umidade_max),
    wind: wind || null,
  };
}

/**
 * Previsão do INMET por município: os dois primeiros dias por período (manhã,
 * tarde, noite) e os seguintes em um bloco só.
 */
export function parseInmetForecast(body: any, ibge: string): OfficialDay[] {
  const days = body?.[ibge];
  if (!days) throw new Error('INMET sem previsão para o município');
  return Object.entries<any>(days).map(([key, value]) => {
    const [day, month, year] = key.split('/');
    const periods = value.manha
      ? (['manha', 'tarde', 'noite'] as const)
          .filter((name) => value[name])
          .map((name) => period(name, value[name]))
      : [period('dia', value)];
    return { date: `${year}-${month}-${day}`, periods };
  });
}
