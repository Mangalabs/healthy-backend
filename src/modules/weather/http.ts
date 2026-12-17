const USER_AGENT = 'healthy-app-weather/1.0';

/** GET com prazo e erro claro. Sem dados de quem usa o app no cabeçalho. */
export async function getText(
  url: string,
  timeoutMs = 10_000,
): Promise<string> {
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`${new URL(url).host} respondeu ${response.status}`);
  }
  return response.text();
}

export async function getJson<T = any>(
  url: string,
  timeoutMs?: number,
): Promise<T> {
  return JSON.parse(await getText(url, timeoutMs)) as T;
}
