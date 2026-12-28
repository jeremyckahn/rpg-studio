export type ProviderErrorKind =
  | 'auth'
  | 'billing'
  | 'not-found'
  | 'bad-request'
  | 'context'
  | 'rate-limit'
  | 'server'
  | 'network'
  | 'bad-response'

/** A request that failed, in words the user can act on. */
export class ProviderError extends Error {
  override readonly name = 'ProviderError'
  readonly kind: ProviderErrorKind
  /** What the endpoint asked for in `retry-after`, in milliseconds. */
  readonly retryAfterMs: number | undefined

  constructor(
    kind: ProviderErrorKind,
    message: string,
    options: { readonly cause?: unknown; readonly retryAfterMs?: number | undefined } = {},
  ) {
    super(message, { cause: options.cause })
    this.kind = kind
    this.retryAfterMs = options.retryAfterMs
  }

  /** Whether sending the same request again may work. */
  get retryable(): boolean {
    return ['rate-limit', 'server', 'network', 'bad-response'].includes(this.kind)
  }
}

const isLocal = (url: string): boolean => {
  const { hostname } = new URL(url)
  return hostname === 'localhost' || hostname === '[::1]' || /^127\./.test(hostname)
}

/**
 * A browser hides why a request did not get through (blocked by CORS, wrong address, server
 * off), so name the likely causes for this address.
 */
export const networkError = (baseUrl: string, cause: unknown): ProviderError => {
  const { origin } = new URL(baseUrl)
  // This package also runs outside a browser, where there is no page.
  const { location: page } = globalThis as {
    readonly location?: { readonly origin: string; readonly protocol: string }
  }
  const hint = isLocal(baseUrl)
    ? `Is the model server running? It must also allow requests from this page${page ? ` (${page.origin})` : ''}: for Ollama set OLLAMA_ORIGINS, in LM Studio turn on CORS.`
    : page?.protocol === 'https:' && baseUrl.startsWith('http:')
      ? 'This page is on https, and browsers block it from calling an http address that is not on this computer.'
      : 'Check the address and your connection. Some services do not allow calls from a web page (CORS); OpenRouter is one way to reach their models.'
  return new ProviderError('network', `Could not reach ${origin}. ${hint}`, { cause })
}

const retryAfter = (headers: Headers | undefined): number | undefined => {
  const value = headers?.get('retry-after')
  if (!value) return undefined
  const seconds = Number(value)
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - Date.now()
  return Number.isFinite(ms) && ms >= 0 ? ms : undefined
}

const TOO_LONG = /context.{0,20}(?:length|window|size|limit)|prompt is too long|too many tokens/i

/** Turns an HTTP failure into something a person can act on. `detail` is the endpoint's own text. */
export const httpError = (
  status: number,
  detail: string,
  headers?: Headers,
  cause?: unknown,
): ProviderError => {
  const said = detail ? ` The service said: ${detail.slice(0, 500)}` : ''
  const make = (kind: ProviderErrorKind, message: string): ProviderError =>
    new ProviderError(kind, message, { cause, retryAfterMs: retryAfter(headers) })
  if (status === 401) return make('auth', `The API key was not accepted.${said}`)
  if (status === 402) return make('billing', `The account has no credit for this.${said}`)
  if (status === 403) return make('auth', `This API key may not do that.${said}`)
  if (status === 404) return make('not-found', `The address or the model was not found.${said}`)
  if (status === 413) return make('context', `The conversation is too long for the model.${said}`)
  if (status === 429) {
    // Out of credit is also a 429 at some services, and waiting does not help.
    return /quota|billing|credit/i.test(detail)
      ? make('billing', `The account is out of credit or over its quota.${said}`)
      : make('rate-limit', `The service is limiting requests.${said}`)
  }
  if (status >= 500 || status === 408) {
    return make('server', `The service had a problem (${status}).${said}`)
  }
  if (TOO_LONG.test(detail)) {
    return make('context', `The conversation is too long for the model.${said}`)
  }
  if (/credit balance/i.test(detail)) return make('billing', `The account is out of credit.${said}`)
  return make('bad-request', `The service refused the request (${status}).${said}`)
}

export const isAbortError = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'AbortError' || error.name === 'APIUserAbortError')

/** Rejections that are the user pressing Stop stay as they are; callers check the signal. */
export const abortError = (): Error => new DOMException('Stopped', 'AbortError')
