/**
 * Output hygiene for anything returned to the model or written to logs.
 * Order matters: redact first, then truncate, so a secret straddling the
 * truncation boundary can never survive as a partial prefix.
 *
 * Moovila report data carries many `...ID` and `...GUID` fields, so key-name
 * redaction is limited to exact credential names; the token itself is caught
 * by exact match (the token in use) and by shape (Bearer values and JWTs).
 */

export const REDACTED = '[REDACTED]';

/** Normalized (lower-case, no `_`/`-`) key names whose string values are credentials. */
const SENSITIVE_KEYS = new Set([
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'xmoovilaaccesstoken',
  'authorization',
  'apikey',
  'password',
  'secret',
  'clientsecret',
]);

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEYS.has(key.toLowerCase().replace(/[_-]/g, ''));
}

/** Recursively replaces string values under credential-named keys. Returns a new value; the input is not mutated. */
export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 64) return REDACTED;
  if (Array.isArray(value)) return value.map((v) => redactValue(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      out[key] = isSensitiveKey(key) && typeof v === 'string' && v.length > 0 ? REDACTED : redactValue(v, depth + 1);
    }
    return out;
  }
  return value;
}

const BEARER = /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi;

/**
 * Maximal dotted chains of base64url runs (`a.b.c...`). The lookbehind lets a
 * match start only at the beginning of a run, so every character is scanned a
 * constant number of times: linear even on hostile input such as a megabyte
 * of `eyJeyJ...` (an unanchored `eyJ...{8,}` pattern is quadratic there).
 */
const DOTTED_CHAIN = /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+/g;

/**
 * Redacts JWTs (Moovila access tokens are JWTs): three consecutive segments
 * where the first contains `eyJ` followed by 8+ characters and the other two
 * have 8+ characters. Text glued in front of the `eyJ` is kept, so a JWT
 * glued to other characters is still caught.
 */
function redactJwts(text: string): string {
  return text.replace(DOTTED_CHAIN, (chain) => {
    const segs = chain.split('.');
    const out: string[] = [];
    for (let i = 0; i < segs.length; ) {
      const at = segs[i].indexOf('eyJ');
      if (at >= 0 && segs[i].length - at >= 11 && (segs[i + 1]?.length ?? 0) >= 8 && (segs[i + 2]?.length ?? 0) >= 8) {
        out.push(segs[i].slice(0, at) + REDACTED);
        i += 3;
      } else {
        out.push(segs[i]);
        i += 1;
      }
    }
    return out.join('.');
  });
}

/** Pattern-based redaction plus exact removal of any secrets known for this request. */
export function redactText(text: string, knownSecrets: readonly (string | undefined)[] = []): string {
  let out = text;
  for (const secret of knownSecrets) {
    if (secret && secret.length >= 4) out = out.split(secret).join(REDACTED);
  }
  return redactJwts(out.replace(BEARER, REDACTED));
}

export function truncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const omitted = text.length - maxChars;
  return `${text.slice(0, maxChars)}\n\n[truncated: ${omitted} more characters omitted. Use a smaller offset/limit page or a later lastChangedDate.]`;
}

/**
 * An array is cut on record boundaries so the model always gets valid JSON
 * and an exact count to resume paging from. At least one record is kept; if
 * that one alone is over the cap, it is character-truncated.
 */
function renderArray(items: unknown[], maxChars: number, knownSecrets: readonly (string | undefined)[]): string {
  const parts: string[] = [];
  let size = 2;
  for (const item of items) {
    const part = redactText(JSON.stringify(redactValue(item)) ?? 'null', knownSecrets);
    if (parts.length > 0 && size + 1 + part.length > maxChars) break;
    parts.push(part);
    size += part.length + (parts.length > 1 ? 1 : 0);
  }
  const json = truncate(`[${parts.join(',')}]`, maxChars);
  if (parts.length === items.length) return json;
  return `${json}\n\n[truncated: showing the first ${parts.length} of ${items.length} records to stay under the output limit. On a paged list tool, continue with offset = this call's offset + ${parts.length}.]`;
}

/** Serializes, redacts, then truncates. The single exit path for tool output. */
export function renderSafe(value: unknown, maxChars: number, knownSecrets: readonly (string | undefined)[] = []): string {
  if (Array.isArray(value)) return renderArray(value, maxChars, knownSecrets);
  const text = typeof value === 'string' ? value : (JSON.stringify(redactValue(value)) ?? 'null');
  return truncate(redactText(text, knownSecrets), maxChars);
}
