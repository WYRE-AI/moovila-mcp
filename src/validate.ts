import { ArgumentError } from './types.js';

const MAX_SEGMENT = 256;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Returns one URL path segment, percent-encoded. Rejects anything that could
 * change which endpoint is hit: non-strings, empty, `.`, `..`, `/` or `\`,
 * percent-encoded separators or dots, and control characters. The URL is
 * also checked against the expected path after it is built (client.ts).
 */
export function pathSegment(value: unknown, key: string): string {
  if (typeof value !== 'string') throw new ArgumentError(`"${key}" is required and must be a string ID.`);
  const s = value.trim();
  if (
    s.length === 0 ||
    s.length > MAX_SEGMENT ||
    s === '.' ||
    s === '..' ||
    /[/\\]/.test(s) ||
    /%(2f|5c|2e)/i.test(s) ||
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u001f\u007f]/.test(s)
  ) {
    throw new ArgumentError(`Invalid "${key}": must be a single ID (1-${MAX_SEGMENT} characters) without ".", "..", "/", or "\\".`);
  }
  return encodeURIComponent(s);
}

/** Every Moovila ID is a GUID (spec: `format: uuid`). Runs the generic segment checks first, then requires the GUID shape. */
export function guid(value: unknown, key: string): string {
  const segment = pathSegment(value, key);
  if (!GUID.test(segment)) throw new ArgumentError(`Invalid "${key}": must be a GUID such as 3f2b6c1e-8a4d-4b7e-9c2a-1d5e6f7a8b9c.`);
  return segment;
}

/** A zone is required: ASP.NET binds a zone-less value as DateTimeKind.Unspecified, which the server may read as its local time. */
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,7})?)?(Z|[+-]\d{2}:\d{2})$/;

/** ISO 8601 date-time with Z or an offset (spec: `format: date-time`), checked for shape and for being a real calendar value. */
export function dateTime(value: unknown, key: string): string {
  const s = typeof value === 'string' ? value.trim() : '';
  if (!DATE_TIME.test(s) || !Number.isFinite(Date.parse(s))) {
    throw new ArgumentError(`Invalid "${key}": must be an ISO 8601 date-time with Z or a UTC offset, e.g. 2026-10-01T00:00:00Z.`);
  }
  return s;
}
