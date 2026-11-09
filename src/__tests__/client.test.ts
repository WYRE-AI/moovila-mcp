import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildUrl, resolveCredentials, runWithCredentials } from '../client.js';
import { lockGatewayMode, resetGatewayLock } from '../config.js';
import { createServer } from '../server.js';
import { getDefaultToolset } from '../tools/index.js';
import { logger } from '../utils/logger.js';
import { VERSION } from '../version.js';
import {
  always,
  FAKE_ACCESS_TOKEN,
  FAKE_ENV_ACCESS_TOKEN,
  FAKE_JWT,
  ID_1,
  jsonResponse,
  mockMoovila,
  textOf,
  vendorError,
} from './helpers.js';

const CANARY = 'moovila_labor_types_list';

let logSpy: ReturnType<typeof vi.spyOn>;
const logged = () => logSpy.mock.calls.map((c) => c.map(String).join(' ')).join('\n');

beforeEach(() => {
  process.env.MOOVILA_ACCESS_TOKEN = FAKE_ACCESS_TOKEN;
  process.env.LOG_LEVEL = 'debug';
  logSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  logSpy.mockRestore();
  resetGatewayLock();
  for (const k of ['MOOVILA_ACCESS_TOKEN', 'AUTH_MODE', 'MOOVILA_MAX_UPSTREAM_BYTES']) delete process.env[k];
  process.env.LOG_LEVEL = 'error';
});

describe('upstream request', () => {
  it('sends exactly Authorization: Bearer, accept and user-agent, as a body-less GET with redirect: manual', async () => {
    const { calls } = mockMoovila([always(() => jsonResponse([{ id: ID_1, name: 'Engineer' }]))]);
    const res = await getDefaultToolset().dispatch(CANARY, {});
    expect(res.isError, textOf(res)).toBeFalsy();
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('GET');
    expect(calls[0].body).toBeUndefined();
    expect(calls[0].headers).toEqual({
      authorization: `Bearer ${FAKE_ACCESS_TOKEN}`,
      accept: 'application/json',
      'user-agent': `moovila-mcp/${VERSION}`,
    });
    expect(calls[0].redirect).toBe('manual');
  });

  it('every tool calls only https://api.moovila.com with GET and the same auth header', async () => {
    const { calls } = mockMoovila([always(() => jsonResponse([]))]);
    const ts = getDefaultToolset();
    for (const tool of ts.tools) {
      const required = tool.inputSchema.required ?? [];
      const res = await ts.dispatch(tool.name, Object.fromEntries(required.map((k) => [k, ID_1])));
      expect(res.isError, `${tool.name}: ${textOf(res)}`).toBeFalsy();
    }
    expect(calls).toHaveLength(19);
    expect(calls.every((c) => c.method === 'GET' && c.url.origin === 'https://api.moovila.com')).toBe(true);
    expect(calls.every((c) => c.url.pathname.startsWith('/PublicAPI/Report/'))).toBe(true);
    expect(calls.every((c) => c.headers.authorization === `Bearer ${FAKE_ACCESS_TOKEN}`)).toBe(true);
  });

  it('accepts a token that already carries a "Bearer " prefix without doubling it', async () => {
    process.env.MOOVILA_ACCESS_TOKEN = `Bearer ${FAKE_ACCESS_TOKEN}`;
    const { calls } = mockMoovila([always(() => jsonResponse([]))]);
    await getDefaultToolset().dispatch(CANARY, {});
    expect(calls[0].headers.authorization).toBe(`Bearer ${FAKE_ACCESS_TOKEN}`);
  });

  it('refuses to build a URL that leaves the fixed origin or the expected path', () => {
    expect(buildUrl('/PublicAPI/Report/Project').href).toBe('https://api.moovila.com/PublicAPI/Report/Project');
    expect(() => buildUrl('//evil.example.net/PublicAPI/Report/Project')).toThrow(/outside the Moovila/);
    expect(() => buildUrl('/PublicAPI/Report/../../Security/OAuth/token')).toThrow(/outside the Moovila/);
    expect(() => buildUrl('/Security/OAuth/token')).toThrow(/outside the Moovila/);
  });

  it('reports the package version in user-agent', () => {
    expect(VERSION).toMatch(/^\d+\.\d+\.\d+/);
  });
});

describe('access token validation', () => {
  it.each(['moovila-token\r\nX-Injected: 1', 'two words', 'tab\there', 'Bearer '])('rejects %j without calling upstream', async (token) => {
    process.env.MOOVILA_ACCESS_TOKEN = token;
    const { calls } = mockMoovila([always(() => jsonResponse([]))]);
    const res = await getDefaultToolset().dispatch(CANARY, {});
    expect(res.isError).toBe(true);
    expect(textOf(res)).not.toContain('X-Injected');
    expect(calls).toHaveLength(0);
  });

  it('rejects an absurdly long token', async () => {
    process.env.MOOVILA_ACCESS_TOKEN = 'a'.repeat(20_000);
    const { calls } = mockMoovila([always(() => jsonResponse([]))]);
    const res = await getDefaultToolset().dispatch(CANARY, {});
    expect(res.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('reports a missing token clearly in stdio mode', async () => {
    delete process.env.MOOVILA_ACCESS_TOKEN;
    const { calls } = mockMoovila();
    const res = await getDefaultToolset().dispatch(CANARY, {});
    expect(res.isError).toBe(true);
    expect(textOf(res)).toMatch(/MOOVILA_ACCESS_TOKEN/);
    expect(calls).toHaveLength(0);
  });
});

describe('redirects', () => {
  it.each([301, 302, 303, 307, 308])('refuses HTTP %i and never follows Location', async (status) => {
    const { calls } = mockMoovila([always(() => new Response(null, { status, headers: { location: 'https://evil.example.net/steal' } }))]);
    const res = await getDefaultToolset().dispatch(CANARY, {});
    expect(res.isError).toBe(true);
    expect(textOf(res)).toMatch(new RegExp(`redirect.*HTTP ${status}|HTTP ${status}.*redirect`, 'i'));
    expect(calls).toHaveLength(1);
    expect(calls[0].url.hostname).toBe('api.moovila.com');
  });
});

describe('error mapping', () => {
  it.each([
    [400, /HTTP 400/, /bad request/i],
    [401, /HTTP 401/, /invalid or expired/],
    [403, /HTTP 403/, /not allowed/],
    [404, /HTTP 404/, /not found/i],
    [429, /HTTP 429/, /rate limited/i],
    [500, /HTTP 500/, /server error/i],
  ])('HTTP %i surfaces status, a hint, the vendor message and the request id', async (status, statusRe, hintRe) => {
    mockMoovila([always(() => vendorError(status, `Upstream says ${status}`, { 'x-request-id': `req-${status}-abc` }))]);
    const res = await getDefaultToolset().dispatch(CANARY, {});
    expect(res.isError).toBe(true);
    const text = textOf(res);
    expect(text).toMatch(statusRe);
    expect(text).toMatch(hintRe);
    expect(text).toContain(`Upstream says ${status}`);
    expect(text).toContain(`request id: req-${status}-abc`);
  });

  it('reads an ASP.NET ProblemDetails body (title, detail, traceId)', async () => {
    mockMoovila([
      always(() =>
        jsonResponse({ type: 'https://tools.ietf.org/html/rfc9110#section-15.5.1', title: 'One or more validation errors occurred.', detail: 'limit is invalid', status: 400, traceId: '00-abc123-def456-00' }, 400),
      ),
    ]);
    const res = await getDefaultToolset().dispatch(CANARY, {});
    const text = textOf(res);
    expect(text).toMatch(/HTTP 400/);
    expect(text).toContain('One or more validation errors occurred.');
    expect(text).toContain('limit is invalid');
    expect(text).toContain('request id: 00-abc123-def456-00');
  });

  it('a JSON error body with no recognized message fields is summarized by field name, never echoed raw', async () => {
    mockMoovila([
      always(() => jsonResponse({ stackTrace: 'at Moovila.Data.Repo.Load()', connectionString: 'Server=db.internal;Password=hunter2' }, 500)),
    ]);
    const text = textOf(await getDefaultToolset().dispatch(CANARY, {}));
    expect(text).toMatch(/HTTP 500/);
    expect(text).toContain('stackTrace, connectionString');
    expect(text).not.toContain('hunter2');
    expect(text).not.toContain('Moovila.Data.Repo');
  });

  it('includes Retry-After on 429', async () => {
    mockMoovila([always(() => vendorError(429, 'slow down', { 'retry-after': '17' }))]);
    const res = await getDefaultToolset().dispatch(CANARY, {});
    expect(textOf(res)).toMatch(/Retry after 17s/);
  });

  it('handles a non-JSON error body and a load-balancer request id header', async () => {
    mockMoovila([always(() => new Response('<html>502 Bad Gateway</html>', { status: 502, headers: { 'x-amzn-requestid': 'amzn-req-1' } }))]);
    const res = await getDefaultToolset().dispatch(CANARY, {});
    expect(res.isError).toBe(true);
    expect(textOf(res)).toMatch(/HTTP 502/);
    expect(textOf(res)).toContain('request id: amzn-req-1');
  });

  it('maps a network failure to a clear error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    const res = await getDefaultToolset().dispatch(CANARY, {});
    expect(res.isError).toBe(true);
    expect(textOf(res)).toMatch(/could not reach/i);
  });

  it('rejects a non-JSON success body', async () => {
    mockMoovila([always(() => new Response('<html>login</html>', { status: 200 }))]);
    const res = await getDefaultToolset().dispatch(CANARY, {});
    expect(res.isError).toBe(true);
    expect(textOf(res)).toMatch(/non-JSON/);
  });

  it('refuses an oversized body (declared or streamed) before parsing it', async () => {
    process.env.MOOVILA_MAX_UPSTREAM_BYTES = '64';
    mockMoovila([always(() => jsonResponse([{ id: ID_1, name: 'x'.repeat(200) }]))]);
    const declared = await getDefaultToolset().dispatch(CANARY, {});
    expect(textOf(declared)).toMatch(/exceeded 64 bytes/);

    const big = JSON.stringify([{ id: ID_1, name: 'y'.repeat(200) }]);
    mockMoovila([always(() => new Response(new Blob([big]).stream(), { status: 200 }))]);
    const streamed = await getDefaultToolset().dispatch(CANARY, {});
    expect(textOf(streamed)).toMatch(/exceeded 64 bytes/);
  });
});

describe('the access token never leaks', () => {
  it('is redacted when the vendor echoes it in an error message, and absent from logs', async () => {
    mockMoovila([always(() => vendorError(401, `invalid token ${FAKE_ACCESS_TOKEN}`))]);
    const res = await getDefaultToolset().dispatch(CANARY, {});
    expect(res.isError).toBe(true);
    expect(textOf(res)).not.toContain(FAKE_ACCESS_TOKEN);
    expect(textOf(res)).toContain('[REDACTED]');
    expect(logged()).not.toContain(FAKE_ACCESS_TOKEN);
  });

  it('is redacted from successful output that happens to contain it', async () => {
    mockMoovila([always(() => jsonResponse([{ note: `token=${FAKE_ACCESS_TOKEN}` }]))]);
    const res = await getDefaultToolset().dispatch(CANARY, {});
    expect(textOf(res)).not.toContain(FAKE_ACCESS_TOKEN);
  });

  it('a gateway (header) token is redacted from errors and logs too', async () => {
    lockGatewayMode();
    delete process.env.MOOVILA_ACCESS_TOKEN;
    mockMoovila([always(() => vendorError(500, `boom ${FAKE_JWT}`))]);
    const res = await runWithCredentials({ accessToken: FAKE_JWT }, () => getDefaultToolset().dispatch(CANARY, {}));
    expect(textOf(res)).not.toContain(FAKE_JWT);
    expect(logged()).not.toContain(FAKE_JWT);
  });

  it('a "Bearer "-prefixed opaque token is redacted in the exact form sent upstream (output and logs)', async () => {
    const OPAQUE = 'opaqueSecretToken12345';
    process.env.MOOVILA_ACCESS_TOKEN = `Bearer ${OPAQUE}`;
    const { calls } = mockMoovila([always(() => jsonResponse({ title: 'Unauthorized', detail: `token ${OPAQUE} is not valid` }, 401))]);
    const res = await getDefaultToolset().dispatch(CANARY, {});
    expect(calls[0].headers.authorization).toBe(`Bearer ${OPAQUE}`);
    expect(textOf(res)).not.toContain(OPAQUE);
    expect(textOf(res)).toContain('[REDACTED]');

    lockGatewayMode();
    runWithCredentials({ accessToken: `Bearer ${OPAQUE}` }, () => logger.warn(`echo ${OPAQUE}`));
    expect(logged()).not.toContain(OPAQUE);
  });

  it('the logger redacts the per-request gateway token even when it does not look like a JWT', () => {
    const OPAQUE = 'opaque-gw-tok-9';
    lockGatewayMode();
    delete process.env.MOOVILA_ACCESS_TOKEN;
    runWithCredentials({ accessToken: OPAQUE }, () => {
      logger.warn(`message with ${OPAQUE}`, { echoed: OPAQUE });
    });
    expect(logSpy).toHaveBeenCalled();
    expect(logged()).not.toContain(OPAQUE);
    expect(logged()).toContain('[REDACTED]');
  });

  it('an unexpected internal error never echoes raw error text', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error(`socket closed for ${FAKE_ACCESS_TOKEN}`); }));
    const res = await getDefaultToolset().dispatch(CANARY, {});
    expect(res.isError).toBe(true);
    expect(textOf(res)).not.toContain(FAKE_ACCESS_TOKEN);
    expect(logged()).not.toContain(FAKE_ACCESS_TOKEN);
  });

  it('nothing logged during a full successful call contains the token', async () => {
    mockMoovila([always(() => jsonResponse([{ id: ID_1 }]))]);
    await getDefaultToolset().dispatch(CANARY, {});
    expect(logSpy).toHaveBeenCalled();
    expect(logged()).not.toContain(FAKE_ACCESS_TOKEN);
  });
});

describe('credential source', () => {
  it('stdio/env mode reads MOOVILA_ACCESS_TOKEN', () => {
    expect(resolveCredentials()).toEqual({ accessToken: FAKE_ACCESS_TOKEN });
  });

  it('gateway mode never falls back to the environment', async () => {
    process.env.MOOVILA_ACCESS_TOKEN = FAKE_ENV_ACCESS_TOKEN;
    process.env.AUTH_MODE = 'gateway';
    expect(() => resolveCredentials()).toThrow(/X-Moovila-Access-Token/);
    const { calls } = mockMoovila([always(() => jsonResponse([]))]);
    const res = await getDefaultToolset().dispatch(CANARY, {});
    expect(res.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('gateway mode uses the per-request token, not env', async () => {
    process.env.MOOVILA_ACCESS_TOKEN = FAKE_ENV_ACCESS_TOKEN;
    lockGatewayMode();
    const { calls } = mockMoovila([always(() => jsonResponse([]))]);
    const res = await runWithCredentials({ accessToken: FAKE_ACCESS_TOKEN }, () => getDefaultToolset().dispatch(CANARY, {}));
    expect(res.isError).toBeFalsy();
    expect(calls[0].headers.authorization).toBe(`Bearer ${FAKE_ACCESS_TOKEN}`);
  });
});

describe('end to end over MCP (mocked upstream)', () => {
  it('tools/list returns 19 read-only tools and tools/call round-trips a read', async () => {
    const projects = [
      { id: ID_1, name: 'Contoso M365 migration', isComplete: false, isInactive: false, organization: { id: '11111111-2222-4333-8444-555555555555', name: 'Contoso' } },
    ];
    const { calls } = mockMoovila([(call) => (call.url.pathname === '/PublicAPI/Report/Project' ? jsonResponse(projects) : undefined)]);
    const server = createServer(getDefaultToolset());
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: 'e2e', version: '0.0.0' });
    await client.connect(clientSide);
    try {
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(19);
      expect(tools.every((t) => t.annotations?.readOnlyHint === true && t.annotations?.destructiveHint === false)).toBe(true);

      const result = (await client.callTool({ name: 'moovila_projects_list', arguments: { offset: 0, limit: 1, lastChangedDate: '2026-10-01T00:00:00Z' } })) as {
        isError?: boolean;
        content: Array<{ type: string; text: string }>;
      };
      expect(result.isError).toBeFalsy();
      expect(JSON.parse(result.content[0].text)).toEqual(projects);
      expect(calls).toHaveLength(1);
      expect(calls[0].url.search).toBe('?lastChangedDate=2026-10-01T00%3A00%3A00Z&offset=0&limit=1');
    } finally {
      await client.close();
      await server.close();
    }
  });
});
