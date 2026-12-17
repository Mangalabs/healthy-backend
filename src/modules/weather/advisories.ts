import { THRESHOLDS } from './providers/open-meteo';
import { Advisory, ModelForecast } from './weather.types';

/**
 * "Atenção" tirada da previsão. Não é aviso nem alerta oficial, e o app
 * mostra isso em cada uma.
 */
export function advisoriesFor({ current, daily }: ModelForecast): Advisory[] {
  const today = daily[0];
  const found: Advisory[] = [];
  const add = (kind: Advisory['kind'], title: string, detail: string) =>
    found.push({ kind, title, detail });
  const when = (now: boolean) => (now ? 'agora' : 'hoje');

  if (current?.storm || today?.storm) {
    add(
      'storm',
      'Tempestade prevista',
      `O modelo indica tempestade ${when(!!current?.storm)}.`,
    );
  } else if (
    current?.rain === 'heavy' ||
    today?.rain === 'heavy' ||
    (today?.precipitationMm ?? 0) >= 30
  ) {
    add(
      'heavy_rain',
      'Chuva forte prevista',
      `O modelo indica chuva forte ${when(current?.rain === 'heavy')}.`,
    );
  }
  if (current?.hot || (today?.max ?? 0) >= 37) {
    add(
      'heat',
      'Calor intenso',
      'Beba água ao longo do dia e evite o sol forte.',
    );
  }
  if (current?.cold || (today?.min ?? 99) <= 12) {
    add('cold', 'Frio', 'A temperatura fica baixa. Agasalhe-se ao sair.');
  }
  if (current?.dryAir) {
    add(
      'dry_air',
      'Ar seco',
      `Umidade em ${Math.round(current.humidity)}%. Beba água.`,
    );
  }
  if (current?.windy || (today?.windMax ?? 0) >= THRESHOLDS.windSpeed) {
    add('wind', 'Vento forte', 'Cuidado com objetos soltos e árvores.');
  }
  return found;
}
