import { vi } from 'vitest';
import type { CallToolResult } from '../tools/types.js';

/**
 * Every fake credential used by the test suite lives here. .gitleaks.toml
 * allowlists these exact strings and nothing broader.
 */
export const FAKE_ACCESS_TOKEN = 'moovila-test-access-token-not-real-1234567890';
export const FAKE_ENV_ACCESS_TOKEN = 'moovila-env-token-must-not-be-used-0000';
/** JWT-shaped (Moovila issues JWTs) but signed with nothing; used to prove shape-based redaction. */
export const FAKE_JWT = 'eyJhbGciOiJub25lIn0.eyJzdWIiOiJ0ZXN0LW5vdC1yZWFsLXVzZXIifQ.dGVzdC1zaWduYXR1cmUtbm90LXJlYWw';
export const FAKE_S2S_SECRET = 'test-s2s-7Hq2Lw9Zr4Kx8Mv3Nb6Pc1Td5Fg0Yj';

export const API_BASE = 'https://api.moovila.com';

/** Moovila IDs are GUIDs. */
export const ID_1 = '3f2b6c1e-8a4d-4b7e-9c2a-1d5e6f7a8b9c';
export const ID_2 = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

export function textOf(result: CallToolResult): string {
  const block = result.content?.[0];
  if (!block || block.type !== 'text') throw new Error(`Expected text content, got ${JSON.stringify(block)}`);
  return block.text;
}

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

/** Moovila's spec declares 400/500 bodies as a bare string. */
export function vendorError(status: number, message: string, headers: Record<string, string> = {}): Response {
  return jsonResponse(message, status, headers);
}

export interface RecordedCall {
  method: string;
  url: URL;
  headers: Record<string, string>;
  redirect: RequestRedirect | undefined;
  body: unknown;
}

export type Route = (call: RecordedCall) => Response | undefined | Promise<Response | undefined>;

/**
 * Stubs globalThis.fetch as the Moovila API. Unmatched requests answer 599
 * so a wrong path fails the test loudly instead of looking like a vendor 404.
 */
export function mockMoovila(routes: Route[] = []) {
  const calls: RecordedCall[] = [];
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const call: RecordedCall = { method: init?.method ?? 'GET', url, headers, redirect: init?.redirect, body: init?.body };
    calls.push(call);
    for (const route of routes) {
      const response = await route(call);
      if (response) return response;
    }
    return new Response(`unmatched ${call.method} ${url.pathname}`, { status: 599 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, fetchMock };
}

/** Answers every request with the given response factory. */
export function always(respond: (call: RecordedCall) => Response): Route {
  return (call) => respond(call);
}
