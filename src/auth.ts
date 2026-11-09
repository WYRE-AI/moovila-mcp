import { AccessTokenError } from './types.js';

const MAX_TOKEN_LENGTH = 16 * 1024;

/**
 * Normalizes a Moovila access token. A leading "Bearer " is tolerated so the
 * header is never doubled. The token is restricted to visible ASCII so it can
 * never inject header lines. The token format (JWT or opaque) is not assumed.
 * No error message here ever includes the token.
 */
export function validateAccessToken(raw: string): string {
  const token = raw.trim().replace(/^bearer\s+/i, '');
  if (!token || token.toLowerCase() === 'bearer') throw new AccessTokenError('No Moovila access token was provided.');
  if (token.length > MAX_TOKEN_LENGTH) throw new AccessTokenError('The Moovila access token is too long.');
  if (!/^[\x21-\x7e]+$/.test(token)) throw new AccessTokenError('The Moovila access token contains invalid characters.');
  return token;
}
