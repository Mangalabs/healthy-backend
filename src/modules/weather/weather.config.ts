import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { join } from 'node:path';

/**
 * Endereços das fontes. Ficam configuráveis para trocar de provedor (a
 * Open-Meteo gratuita é só para uso não comercial) e para testar sem rede.
 */
@Injectable()
export class WeatherConfig {
  constructor(private readonly config: ConfigService) {}

  private read(name: string, fallback: string): string {
    return this.config.get<string>(name) || fallback;
  }

  get cacheDir(): string {
    return this.read(
      'WEATHER_CACHE_DIR',
      join(process.cwd(), '.cache', 'weather'),
    );
  }

  get openMeteoUrl(): string {
    return this.read('WEATHER_OPENMETEO_URL', 'https://api.open-meteo.com');
  }

  /** Chave do plano pago da Open-Meteo, quando houver. */
  get openMeteoKey(): string | null {
    return this.config.get<string>('WEATHER_OPENMETEO_KEY') || null;
  }

  get geocodingUrl(): string {
    return this.read(
      'WEATHER_GEOCODING_URL',
      'https://geocoding-api.open-meteo.com',
    );
  }

  get inmetUrl(): string {
    return this.read('WEATHER_INMET_URL', 'https://apiprevmet3.inmet.gov.br');
  }

  get idapUrl(): string {
    return this.read(
      'WEATHER_IDAP_URL',
      'https://idapfile.mdr.gov.br/idap/api/rss/cap',
    );
  }

  get cemadenUrl(): string {
    return this.read(
      'WEATHER_CEMADEN_URL',
      'https://painelalertas.cemaden.gov.br/wsAlertas2',
    );
  }

  get ibgeUrl(): string {
    return this.read('WEATHER_IBGE_URL', 'https://servicodados.ibge.gov.br');
  }
}
