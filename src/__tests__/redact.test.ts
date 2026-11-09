import { describe, expect, it } from 'vitest';
import { maxUpstreamBytes } from '../config.js';
import { redactText, redactValue, REDACTED, renderSafe } from '../redact.js';
import { FAKE_ACCESS_TOKEN, FAKE_JWT } from './helpers.js';

describe('redaction', () => {
  it('removes known secrets, Bearer values, and anything shaped like a JWT', () => {
    expect(redactText(`a ${FAKE_ACCESS_TOKEN} b`, [FAKE_ACCESS_TOKEN])).toBe(`a ${REDACTED} b`);
    expect(redactText(`token: ${FAKE_JWT}`)).toBe(`token: ${REDACTED}`);
    expect(redactText('Authorization: Bearer abc.def-ghi')).toBe(`Authorization: ${REDACTED}`);
  });

  it('keeps Moovila business data and ID fields', () => {
    const body = [
      {
        id: '3f2b6c1e-8a4d-4b7e-9c2a-1d5e6f7a8b9c',
        enterpriseGUID: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
        firstName: 'Ada',
        emailAddress: 'ada@example.com',
        hourlyCost: 85.5,
        resourceTypeID: null,
      },
    ];
    expect(JSON.parse(renderSafe(body, 10_000))).toEqual(body);
  });

  it('redacts string values under credential-named keys', () => {
    expect(
      redactValue({ access_token: 'a', refresh_token: 'r', client_secret: 's', authorization: 'Bearer y', nested: [{ password: 'p', 'X-Moovila-Access-Token': 't' }] }),
    ).toEqual({
      access_token: REDACTED,
      refresh_token: REDACTED,
      client_secret: REDACTED,
      authorization: REDACTED,
      nested: [{ password: REDACTED, 'X-Moovila-Access-Token': REDACTED }],
    });
  });

  it('serializes tool output compactly (no pretty-print whitespace counted against the cap)', () => {
    expect(renderSafe([{ id: 'a' }], 10_000)).toBe('[{"id":"a"}]');
  });

  it('caps upstream bodies at 4 MiB by default', () => {
    delete process.env.MOOVILA_MAX_UPSTREAM_BYTES;
    expect(maxUpstreamBytes()).toBe(4 * 1024 * 1024);
  });

  it('redacts before truncating so a token cannot survive as a prefix', () => {
    const out = renderSafe(`${'x'.repeat(10)}${FAKE_JWT}`, 30);
    expect(out).not.toContain('eyJhbGciOiJub25l');
  });

  it('truncation tells the model how to narrow the query', () => {
    expect(renderSafe('y'.repeat(100), 10)).toMatch(/truncated: 90 more characters omitted.*offset\/limit/);
  });

  it('still redacts a JWT glued to other characters or inside a dotted chain', () => {
    expect(redactText(`abc${FAKE_JWT}`)).toBe(`abc${REDACTED}`);
    expect(redactText(`x_${FAKE_JWT} y`)).toBe(`x_${REDACTED} y`);
    expect(redactText(`host.${FAKE_JWT}`)).toBe(`host.${REDACTED}`);
    expect(redactText(`a..${FAKE_JWT}`)).toBe(`a..${REDACTED}`);
    expect(redactText(`${FAKE_JWT}.${FAKE_JWT}`)).toBe(`${REDACTED}.${REDACTED}`);
    expect(redactText('eyJshort.abcdefgh.abcdefgh')).toBe('eyJshort.abcdefgh.abcdefgh');
    expect(redactText('api.moovila.com/PublicAPI/Report/Project.json')).toBe('api.moovila.com/PublicAPI/Report/Project.json');
  });

  it.each(['eyJ', 'eyJ-', 'eyJ.', 'eyJaaaaaaaa.', 'Bearer '])('redaction is linear: a 1 MiB %j field renders in under 200 ms', (unit) => {
    const field = unit.repeat(Math.ceil((1024 * 1024) / unit.length));
    const started = performance.now();
    renderSafe([{ notes: field }], 60_000, [FAKE_ACCESS_TOKEN]);
    expect(performance.now() - started).toBeLessThan(200);
  });
});

describe('array output is cut on record boundaries', () => {
  const records = Array.from({ length: 10 }, (_, i) => ({ id: i, name: 'n'.repeat(50) }));

  it('returns only whole records as valid JSON and says how many were shown', () => {
    const out = renderSafe(records, 200);
    const [json, note] = out.split('\n\n');
    const shown = JSON.parse(json) as unknown[];
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.length).toBeLessThan(10);
    expect(shown).toEqual(records.slice(0, shown.length));
    expect(json.length).toBeLessThanOrEqual(200);
    expect(note).toContain(`showing the first ${shown.length} of 10 records`);
    expect(note).toContain(`offset + ${shown.length}`);
  });

  it('leaves an array that fits untouched', () => {
    expect(renderSafe(records, 100_000)).toBe(JSON.stringify(records));
  });

  it('still shows (cut off) a single record that alone exceeds the cap', () => {
    const out = renderSafe([{ id: 1, name: 'z'.repeat(500) }, { id: 2 }], 100);
    expect(out).toContain('"id":1');
    expect(out).toMatch(/truncated/);
  });
});
