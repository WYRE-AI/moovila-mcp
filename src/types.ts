/**
 * A Moovila OAuth access token (a JWT, sent as `Authorization: Bearer`). The
 * upstream host is fixed, so the token is the whole credential. The gateway
 * holds the client secret and refresh token; this server only ever sees the
 * short-lived access token.
 */
export interface MoovilaCredentials {
  accessToken: string;
}

/** Caller-supplied arguments failed validation. Never reaches Moovila. */
export class ArgumentError extends Error {}

/** The access token is missing or malformed. Messages never contain the token. */
export class AccessTokenError extends Error {}

/** Any non-2xx, redirect, oversized, malformed, or unreachable upstream response. */
export class MoovilaApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly requestId?: string,
  ) {
    super(message);
  }
}
