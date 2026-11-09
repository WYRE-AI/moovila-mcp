#!/usr/bin/env node
// Spawns the built stdio server (dist/index.js) and checks the tool surface
// plus input and token handling. Makes no network call: the upstream host is
// fixed, so every tool call made here is one the server must refuse before
// any request (a path-traversal ID, a malformed token, an unknown tool).
// Upstream round-trips are covered by the mocked tests in src/__tests__.
// Usage: npm run build && npm run smoke
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

// Contains spaces, so validation refuses it before any request is made.
const MALFORMED_TOKEN = 'smoke token not real 0000';

const EXPECTED = [
  'moovila_labor_types_get',
  'moovila_labor_types_list',
  'moovila_phases_get',
  'moovila_phases_list',
  'moovila_products_get',
  'moovila_products_list',
  'moovila_project_budgets_get',
  'moovila_project_budgets_list',
  'moovila_projects_get',
  'moovila_projects_list',
  'moovila_resource_types_get',
  'moovila_resource_types_list',
  'moovila_tasks_get',
  'moovila_tasks_list',
  'moovila_tasks_list_for_project',
  'moovila_time_entries_get',
  'moovila_time_entries_list',
  'moovila_users_get',
  'moovila_users_list',
];

function fail(message) {
  console.error(`smoke-stdio: FAIL - ${message}`);
  process.exitCode = 1;
}

const transport = new StdioClientTransport({
  command: process.execPath,
  args: ['dist/index.js'],
  env: { PATH: process.env.PATH ?? '', LOG_LEVEL: 'error', MOOVILA_ACCESS_TOKEN: MALFORMED_TOKEN },
});
const client = new Client({ name: 'smoke', version: '0.0.0' });

try {
  await client.connect(transport);
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name).sort();
  if (tools.length !== 19) fail(`expected 19 tools, got ${tools.length}`);
  if (JSON.stringify(names) !== JSON.stringify(EXPECTED)) fail(`tool names differ: ${names.join(', ')}`);
  if (!tools.every((t) => t.annotations?.readOnlyHint === true && t.annotations?.destructiveHint === false)) fail('a tool is not annotated read-only');

  const traversal = await client.callTool({ name: 'moovila_projects_get', arguments: { projectID: '../../Security/OAuth/token' } });
  const traversalText = traversal.content?.[0]?.text ?? '';
  if (!traversal.isError || !/projectID/.test(traversalText)) fail(`path traversal was not refused: ${traversalText.slice(0, 200)}`);

  const refused = await client.callTool({ name: 'moovila_labor_types_list', arguments: {} });
  const text = refused.content?.[0]?.text ?? '';
  if (!refused.isError || !/invalid characters/.test(text)) fail(`malformed token was not refused: ${text.slice(0, 200)}`);
  if (text.includes(MALFORMED_TOKEN)) fail('token leaked into tool output');

  const unknown = await client.callTool({ name: 'moovila_projects_delete', arguments: {} });
  if (!unknown.isError) fail('unknown tool did not error');

  if (!process.exitCode) console.log(`smoke-stdio: OK (${tools.length} read-only tools; traversal ID and malformed token refused without a network call)`);
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
} finally {
  await client.close().catch(() => {});
}
