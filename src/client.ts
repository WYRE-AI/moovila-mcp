/**
 * The only path to the Moovila Public API. The host is a compile-time
 * constant (never tenant-supplied), so there is no base-URL, host-allowlist,
 * or DNS-pinning layer; what remains is the request contract:
 * - GET only, no body, fixed headers, redirect: "manual" and every 3xx is an error;
 * - the URL is built from an already-encoded path and checked to stay on
 *   https://api.moovila.com, under /PublicAPI/Report/, at exactly that path;
 * - response bodies are bounded while streaming;
 * - vendor errors keep HTTP status, message, and any request/trace id.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { normalizeAccessToken, validateAccessToken } from './auth.js';
import { ACCESS_TOKEN_ENV, isGatewayMode, maxUpstreamBytes, requestTimeoutMs } from './config.js';
import { AccessTokenError, ArgumentError, MoovilaApiError, type MoovilaCredentials } from './types.js';
import { VERSION } from './version.js';

export const MOOVILA_API_BASE = 'https://api.moovila.com';
const API_PATH_PREFIX = '/PublicAPI/Report/';

const credentialStore = new AsyncLocalStorage<MoovilaCredentials>();
const callerSignal = new AsyncLocalStorage<AbortSignal>();

/** Runs fn with per-request credentials (gateway mode: from X-Moovila-Access-Token), stored normalized. */
export function runWithCredentials<T>(creds: MoovilaCredentials, fn: () => T): T {
  return credentialStore.run({ accessToken: normalizeAccessToken(creds.accessToken) }, fn);
}

/** The per-request (gateway) token in scope, if any. Used by the logger to redact it exactly. */
export function scopedAccessToken(): string | undefined {
  return credentialStore.getStore()?.accessToken || undefined;
}

/** Per-request credentials if in scope; otherwise MOOVILA_ACCESS_TOKEN, except in gateway mode, which never reads env. */
export function resolveCredentials(): MoovilaCredentials {
  const scoped = credentialStore.getStore();
  if (scoped) return scoped;
  if (isGatewayMode()) {
    throw new AccessTokenError('No Moovila access token on this request. Gateway mode requires the X-Moovila-Access-Token header.');
  }
  const accessToken = normalizeAccessToken(process.env[ACCESS_TOKEN_ENV] ?? '');
  if (!accessToken) throw new AccessTokenError(`No Moovila access token configured. Set ${ACCESS_TOKEN_ENV}.`);
  return { accessToken };
}

/** Runs fn with the MCP request's cancellation signal, so upstream calls abort when the client cancels or disconnects. */
export function runWithAbortSignal<T>(signal: AbortSignal | undefined, fn: () => T): T {
  return signal ? callerSignal.run(signal, fn) : fn();
}

function requestSignal(): AbortSignal {
  const timeout = AbortSignal.timeout(requestTimeoutMs());
  const caller = callerSignal.getStore();
  return caller ? AbortSignal.any([timeout, caller]) : timeout;
}

export type QueryValue = string | number;

export function buildUrl(path: string, query: Record<string, QueryValue | undefined> = {}): URL {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.append(key, String(value));
  }
  const qs = params.toString();
  const url = new URL(`${path}${qs ? `?${qs}` : ''}`, MOOVILA_API_BASE);
  if (url.origin !== MOOVILA_API_BASE || url.pathname !== path || !path.startsWith(API_PATH_PREFIX)) {
    throw new ArgumentError('Refusing to call a path outside the Moovila Public API.');
  }
  return url;
}

/** One GET against the Moovila Public API. `path` must have every dynamic segment already validated and percent-encoded. */
export async function moovilaGet(creds: MoovilaCredentials, path: string, query: Record<string, QueryValue | undefined> = {}): Promise<unknown> {
  const token = validateAccessToken(creds.accessToken);
  const url = buildUrl(path, query);
  const headers = {
    authorization: `Bearer ${token}`,
    accept: 'application/json',
    'user-agent': `moovila-mcp/${VERSION}`,
  };

  let res: Response;
  try {
    res = await fetch(url, { method: 'GET', headers, redirect: 'manual', signal: requestSignal() });
  } catch (err) {
    const aborted = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    throw new MoovilaApiError(aborted ? 'The Moovila API request timed out or was cancelled.' : 'Could not reach the Moovila API (network error).');
  }

  if ((res.status >= 300 && res.status < 400) || res.type === 'opaqueredirect') {
    await res.body?.cancel().catch(() => undefined);
    throw new MoovilaApiError(`Moovila API answered GET ${path} with a redirect (HTTP ${res.status}); refusing to follow it.`, res.status);
  }
  if (!res.ok) throw await vendorError(res);

  const text = await readBoundedText(res, maxUpstreamBytes());
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new MoovilaApiError(`Moovila API returned a non-JSON body for GET ${path}.`, res.status);
  }
}

const MAX_VENDOR_MESSAGE = 1000;
const REQUEST_ID_HEADERS = ['x-request-id', 'request-id', 'x-correlation-id', 'x-amzn-requestid', 'x-amzn-trace-id'];

function hintFor(status: number): string {
  if (status === 400) return ': bad request (check the arguments)';
  if (status === 401) return ': the access token is invalid or expired; reconnect Moovila in the gateway if this persists';
  if (status === 403) return ': the connected Moovila user is not allowed to read this data';
  if (status === 404) return ': resource not found';
  if (status === 429) return ': rate limited';
  if (status >= 500) return ': Moovila server error';
  return '';
}

/**
 * Moovila's spec declares error bodies as a bare string; ASP.NET can also
 * answer with ProblemDetails ({title, detail, traceId}). Both are handled;
 * a JSON object with none of the known message fields is reduced to its
 * field names, and non-JSON text is kept as trimmed text.
 */
async function vendorError(res: Response): Promise<MoovilaApiError> {
  const body = (await readBoundedText(res, 64 * 1024).catch(() => '')).trim();
  let message: string | undefined = body || undefined;
  let requestId: string | undefined;
  try {
    const parsed = JSON.parse(body) as unknown;
    if (typeof parsed === 'string') {
      message = parsed.trim() || undefined;
    } else if (parsed && typeof parsed === 'object') {
      const p = parsed as Record<string, unknown>;
      const parts = [p.title, p.detail, p.message, p.error].filter((v): v is string => typeof v === 'string' && v.trim() !== '');
      // Never echo an unrecognized object raw (it could be an exception dump); name its fields instead.
      message = parts.length ? parts.join(' ') : `Error body fields: ${Object.keys(p).slice(0, 20).join(', ')}.`;
      if (typeof p.traceId === 'string') requestId = p.traceId;
    }
  } catch {
    // Not JSON: keep the raw text.
  }
  for (const name of REQUEST_ID_HEADERS) requestId ??= res.headers.get(name) ?? undefined;

  const status = res.status;
  const retryAfter = status === 429 ? Number.parseInt(res.headers.get('retry-after') ?? '', 10) : Number.NaN;
  const parts = [
    `Moovila API error (HTTP ${status})${hintFor(status)}.`,
    message ? message.slice(0, MAX_VENDOR_MESSAGE) : undefined,
    Number.isFinite(retryAfter) ? `Retry after ${retryAfter}s.` : undefined,
    requestId ? `(request id: ${requestId})` : undefined,
  ];
  return new MoovilaApiError(parts.filter(Boolean).join(' '), status, requestId);
}

/** Reads a response body as text, cancelling the stream as soon as it exceeds maxBytes. */
async function readBoundedText(res: Response, maxBytes: number): Promise<string> {
  const tooLarge = () => new MoovilaApiError(`Moovila API response exceeded ${maxBytes} bytes; use a smaller limit or a later lastChangedDate.`);
  const declared = Number.parseInt(res.headers.get('content-length') ?? '', 10);
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    throw tooLarge();
  }
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}
