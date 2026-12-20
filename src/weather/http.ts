const REQUEST_TIMEOUT_MS = 6500

export class WeatherHttpError extends Error {
  constructor(readonly status: number, readonly retryAfter: string | null) {
    super(`Open-Meteo returned HTTP ${status}`)
  }
}

export async function fetchJson(url: URL, fetcher: typeof fetch, signal?: AbortSignal): Promise<unknown> {
  signal?.throwIfAborted()
  const controller = new AbortController()
  const cancel = () => controller.abort(signal?.reason)
  const timeout = setTimeout(() => controller.abort(new Error('Open-Meteo request timed out')), REQUEST_TIMEOUT_MS)
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    const response = await fetcher(url, { signal: controller.signal, credentials: 'omit' })
    if (!response.ok) throw new WeatherHttpError(response.status, response.headers.get('Retry-After'))
    return await response.json() as unknown
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener('abort', cancel)
  }
}

/** Abort the operation for this consumer without cancelling requests another consumer shares. */
export function withAbort<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return operation
  return new Promise((resolve, reject) => {
    const cancel = () => reject(signal.reason)
    if (signal.aborted) cancel()
    else signal.addEventListener('abort', cancel, { once: true })
    operation.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel))
  })
}
