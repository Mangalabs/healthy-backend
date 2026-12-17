export interface Cached<T> {
  value: T | null;
  /** Falso quando a última tentativa falhou ou ainda não respondeu. */
  ok: boolean;
  updatedAt: Date | null;
}

interface Entry<T> {
  value: T | null;
  updatedAt: Date | null;
  failedAt: number | null;
  loading: Promise<void> | null;
}

/** Depois de uma falha, espera isto antes de tentar de novo. */
const RETRY_AFTER_MS = 60_000;

/**
 * Cache por chave que não repete pedidos iguais em andamento e, quando a fonte
 * falha, devolve o último valor bom dizendo de quando ele é.
 */
export class SourceCache<T> {
  private readonly entries = new Map<string, Entry<T>>();

  constructor(
    private readonly ttlMs: number,
    private readonly load: (key: string) => Promise<T>,
    private readonly now: () => number = Date.now,
    private readonly maxEntries = 500,
  ) {}

  async get(key: string, maxWaitMs = 12_000): Promise<Cached<T>> {
    const entry = this.entry(key);
    const now = this.now();
    const fresh =
      entry.updatedAt !== null && now - entry.updatedAt.getTime() < this.ttlMs;
    const backingOff =
      entry.failedAt !== null && now - entry.failedAt < RETRY_AFTER_MS;

    if (!fresh && !backingOff) {
      // A carga continua mesmo que este pedido desista de esperar.
      entry.loading ??= this.refresh(key, entry);
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([
        entry.loading,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, maxWaitMs);
        }),
      ]);
      clearTimeout(timer);
    }

    return {
      value: entry.value,
      updatedAt: entry.updatedAt,
      ok:
        entry.failedAt === null &&
        entry.updatedAt !== null &&
        this.now() - entry.updatedAt.getTime() < this.ttlMs,
    };
  }

  private async refresh(key: string, entry: Entry<T>): Promise<void> {
    try {
      entry.value = await this.load(key);
      entry.updatedAt = new Date(this.now());
      entry.failedAt = null;
    } catch {
      entry.failedAt = this.now();
    } finally {
      entry.loading = null;
    }
  }

  private entry(key: string): Entry<T> {
    let entry = this.entries.get(key);
    if (!entry) {
      if (this.entries.size >= this.maxEntries) {
        this.entries.delete(this.entries.keys().next().value);
      }
      entry = { value: null, updatedAt: null, failedAt: null, loading: null };
      this.entries.set(key, entry);
    }
    return entry;
  }
}
