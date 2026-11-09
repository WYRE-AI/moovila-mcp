/**
 * Builds a read-only tool from a declarative description of one Moovila
 * Public API endpoint, so every tool validates, encodes, and sends parameters
 * the same way:
 * - each `{name}` in the path is a required GUID, validated and percent-encoded;
 * - `guid` and `date-time` query params are validated before anything is sent;
 * - integers must lie in [minimum, maximum] (maximum defaults to int32, the
 *   spec's format); out-of-range values are rejected, never silently changed,
 *   and an omitted integer with a `default` is sent as that default.
 * The spec has no array, enum, or body parameters, so none are supported here.
 */
import type { Tool, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { moovilaGet, type QueryValue } from '../client.js';
import { ArgumentError } from '../types.js';
import { dateTime, guid } from '../validate.js';
import type { ToolArgs, ToolDef } from './types.js';

export const READ_ONLY: ToolAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

const INT32_MAX = 2_147_483_647;

type Common = { description: string; required?: boolean };

export type Param = (Common & { type: 'guid' | 'date-time' }) | (Common & { type: 'integer'; minimum: number; maximum?: number; default?: number });

export interface Endpoint {
  name: string;
  description: string;
  /** e.g. `/PublicAPI/Report/Project/{projectID}`. */
  path: string;
  /** Description for each `{placeholder}` in `path`. */
  pathParams?: Record<string, string>;
  query?: Record<string, Param>;
}

function schemaFor(p: Param): Record<string, string | number> {
  switch (p.type) {
    case 'guid':
      return { type: 'string', format: 'uuid', description: p.description };
    case 'date-time':
      return { type: 'string', format: 'date-time', description: p.description };
    case 'integer':
      return { type: 'integer', description: p.description, minimum: p.minimum, maximum: p.maximum ?? INT32_MAX, ...(p.default !== undefined ? { default: p.default } : {}) };
  }
}

function queryValue(key: string, p: Param, value: unknown): QueryValue {
  switch (p.type) {
    case 'guid':
      return guid(value, key);
    case 'date-time':
      return dateTime(value, key);
    case 'integer': {
      const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
      if (typeof n !== 'number' || !Number.isInteger(n)) throw new ArgumentError(`"${key}" must be an integer.`);
      if (n < p.minimum) throw new ArgumentError(`"${key}" must be at least ${p.minimum}.`);
      const maximum = p.maximum ?? INT32_MAX;
      if (n > maximum) throw new ArgumentError(`"${key}" must be at most ${maximum}.`);
      return n;
    }
  }
}

export function endpointTool(spec: Endpoint): ToolDef {
  const pathParams = spec.pathParams ?? {};
  const placeholders = [...spec.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
  if (placeholders.join() !== Object.keys(pathParams).join()) {
    throw new Error(`${spec.name}: pathParams must match the placeholders in ${spec.path}.`);
  }
  const query = spec.query ?? {};

  const properties: Record<string, object> = {};
  for (const [key, description] of Object.entries(pathParams)) properties[key] = { type: 'string', format: 'uuid', description };
  for (const [key, p] of Object.entries(query)) properties[key] = schemaFor(p);
  const required = [...placeholders, ...Object.entries(query).filter(([, p]) => p.required).map(([key]) => key)];

  const tool: Tool = {
    name: spec.name,
    description: spec.description,
    inputSchema: { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false },
    annotations: READ_ONLY,
  };

  return {
    tier: 'read',
    tool,
    handler: (args: ToolArgs, creds) => {
      const path = spec.path.replace(/\{(\w+)\}/g, (_match, key: string) => guid(args[key], key));
      const params: Record<string, QueryValue> = {};
      for (const [key, p] of Object.entries(query)) {
        const value = args[key] ?? (p.type === 'integer' ? p.default : undefined);
        if (value === undefined || value === null) {
          if (p.required) throw new ArgumentError(`"${key}" is required.`);
          continue;
        }
        params[key] = queryValue(key, p, value);
      }
      return moovilaGet(creds, path, params);
    },
  };
}
