import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LIMIT, MAX_LIMIT } from '../tools/catalog.js';
import { getDefaultToolset } from '../tools/index.js';
import { pathSegment } from '../validate.js';
import { always, API_BASE, FAKE_ACCESS_TOKEN, ID_1, jsonResponse, mockMoovila, textOf } from './helpers.js';

/**
 * One row per endpoint in Moovila's published OpenAPI spec
 * (https://api.moovila.com/PublicAPI/swagger/v1/swagger.json, "PublicAPI API"
 * v1, build 0.1.69.0): the tool, the arguments a model sends, and the exact
 * upstream request.
 */
type Row = { tool: string; args: Record<string, unknown>; path: string; query: Array<[string, string]> };

const T0 = '2026-10-01T00:00:00Z';
const PAGE = { lastChangedDate: T0, offset: 200, limit: 50 };
const PAGE_Q: Array<[string, string]> = [['lastChangedDate', T0], ['offset', '200'], ['limit', '50']];
const OFFSET_LIMIT = { offset: 100, limit: 25 };
const OFFSET_LIMIT_Q: Array<[string, string]> = [['offset', '100'], ['limit', '25']];

const ROWS: Row[] = [
  { tool: 'moovila_projects_list', args: PAGE, path: '/PublicAPI/Report/Project', query: PAGE_Q },
  { tool: 'moovila_projects_get', args: { projectID: ID_1 }, path: `/PublicAPI/Report/Project/${ID_1}`, query: [] },
  { tool: 'moovila_project_budgets_list', args: PAGE, path: '/PublicAPI/Report/ProjectBudget', query: PAGE_Q },
  { tool: 'moovila_project_budgets_get', args: { projectID: ID_1 }, path: `/PublicAPI/Report/ProjectBudget/${ID_1}`, query: [] },
  { tool: 'moovila_phases_list', args: PAGE, path: '/PublicAPI/Report/Phase', query: PAGE_Q },
  { tool: 'moovila_phases_get', args: { phaseID: ID_1 }, path: `/PublicAPI/Report/Phase/${ID_1}`, query: [] },
  { tool: 'moovila_tasks_list', args: PAGE, path: '/PublicAPI/Report/Task', query: PAGE_Q },
  {
    tool: 'moovila_tasks_list_for_project',
    args: { projectID: ID_1, ...OFFSET_LIMIT },
    path: '/PublicAPI/Report/Task/TasksForProject',
    query: [['projectID', ID_1], ...OFFSET_LIMIT_Q],
  },
  { tool: 'moovila_tasks_get', args: { taskID: ID_1 }, path: `/PublicAPI/Report/Task/${ID_1}`, query: [] },
  { tool: 'moovila_time_entries_list', args: PAGE, path: '/PublicAPI/Report/TimeEntry', query: PAGE_Q },
  { tool: 'moovila_time_entries_get', args: { timeEntryID: ID_1 }, path: `/PublicAPI/Report/TimeEntry/${ID_1}`, query: [] },
  { tool: 'moovila_users_list', args: OFFSET_LIMIT, path: '/PublicAPI/Report/User', query: OFFSET_LIMIT_Q },
  { tool: 'moovila_users_get', args: { userID: ID_1 }, path: `/PublicAPI/Report/User/${ID_1}`, query: [] },
  { tool: 'moovila_products_list', args: OFFSET_LIMIT, path: '/PublicAPI/Report/Product', query: OFFSET_LIMIT_Q },
  { tool: 'moovila_products_get', args: { productID: ID_1 }, path: `/PublicAPI/Report/Product/${ID_1}`, query: [] },
  { tool: 'moovila_labor_types_list', args: {}, path: '/PublicAPI/Report/LaborType', query: [] },
  { tool: 'moovila_labor_types_get', args: { laborTypeID: ID_1 }, path: `/PublicAPI/Report/LaborType/${ID_1}`, query: [] },
  { tool: 'moovila_resource_types_list', args: {}, path: '/PublicAPI/Report/ResourceType', query: [] },
  { tool: 'moovila_resource_types_get', args: { resourceTypeID: ID_1 }, path: `/PublicAPI/Report/ResourceType/${ID_1}`, query: [] },
];

const INCREMENTAL = ['lastChangedDate', 'offset', 'limit'];
const PAGED = ['offset', 'limit'];

/** Tool argument names per spec endpoint, exactly as the spec names them. */
const SPEC_PARAMS: Record<string, string[]> = {
  moovila_projects_list: INCREMENTAL,
  moovila_projects_get: ['projectID'],
  moovila_project_budgets_list: INCREMENTAL,
  moovila_project_budgets_get: ['projectID'],
  moovila_phases_list: INCREMENTAL,
  moovila_phases_get: ['phaseID'],
  moovila_tasks_list: INCREMENTAL,
  moovila_tasks_list_for_project: ['projectID', ...PAGED],
  moovila_tasks_get: ['taskID'],
  moovila_time_entries_list: INCREMENTAL,
  moovila_time_entries_get: ['timeEntryID'],
  moovila_users_list: PAGED,
  moovila_users_get: ['userID'],
  moovila_products_list: PAGED,
  moovila_products_get: ['productID'],
  moovila_labor_types_list: [],
  moovila_labor_types_get: ['laborTypeID'],
  moovila_resource_types_list: [],
  moovila_resource_types_get: ['resourceTypeID'],
};

const sorted = (pairs: Array<[string, string]>) => [...pairs].sort((a, b) => (a[0] + a[1]).localeCompare(b[0] + b[1]));

beforeEach(() => {
  process.env.MOOVILA_ACCESS_TOKEN = FAKE_ACCESS_TOKEN;
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.MOOVILA_ACCESS_TOKEN;
});

describe('endpoint mapping (all 19 spec endpoints)', () => {
  it('covers exactly the 19 exposed tools', () => {
    expect(ROWS.map((r) => r.tool).sort()).toEqual(getDefaultToolset().tools.map((t) => t.name).sort());
  });

  it.each(ROWS)('$tool -> GET $path', async (row) => {
    const { calls } = mockMoovila([always(() => jsonResponse([]))]);
    const res = await getDefaultToolset().dispatch(row.tool, row.args);
    expect(res.isError, textOf(res)).toBeFalsy();
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call.method).toBe('GET');
    expect(call.url.origin).toBe(API_BASE);
    expect(call.url.pathname).toBe(row.path);
    expect(sorted([...call.url.searchParams.entries()])).toEqual(sorted(row.query));
  });

  it('every tool declares exactly the spec parameters (nothing invented, nothing missing)', () => {
    const declared = Object.fromEntries(getDefaultToolset().tools.map((t) => [t.name, Object.keys(t.inputSchema.properties ?? {}).sort()]));
    const sortedSpec = Object.fromEntries(Object.entries(SPEC_PARAMS).map(([name, params]) => [name, [...params].sort()]));
    expect(declared).toEqual(sortedSpec);
  });

  it('marks every path ID as required, plus projectID on the per-project task list', () => {
    const required = Object.fromEntries(
      getDefaultToolset()
        .tools.filter((t) => (t.inputSchema.required ?? []).length > 0)
        .map((t) => [t.name, [...(t.inputSchema.required ?? [])]]),
    );
    expect(required).toEqual({
      moovila_projects_get: ['projectID'],
      moovila_project_budgets_get: ['projectID'],
      moovila_phases_get: ['phaseID'],
      moovila_tasks_list_for_project: ['projectID'],
      moovila_tasks_get: ['taskID'],
      moovila_time_entries_get: ['timeEntryID'],
      moovila_users_get: ['userID'],
      moovila_products_get: ['productID'],
      moovila_labor_types_get: ['laborTypeID'],
      moovila_resource_types_get: ['resourceTypeID'],
    });
  });

  it('no tool takes an array parameter (the spec has none, so there is no array wire format to get wrong)', () => {
    for (const t of getDefaultToolset().tools) {
      for (const [key, schema] of Object.entries(t.inputSchema.properties ?? {})) {
        expect((schema as { type?: string }).type, `${t.name}.${key}`).not.toBe('array');
      }
    }
  });
});

describe('path parameters', () => {
  it.each(['', '   ', '.', '..', 'a/b', '../Project', 'a\\b', '%2e%2e', 'x%2Fy', 'bad\nid', `${ID_1}/../../Security`])(
    'rejects %j without calling upstream',
    async (value) => {
      const { calls } = mockMoovila([always(() => jsonResponse({}))]);
      const res = await getDefaultToolset().dispatch('moovila_projects_get', { projectID: value });
      expect(res.isError).toBe(true);
      expect(textOf(res)).toMatch(/projectID/);
      expect(calls).toHaveLength(0);
    },
  );

  it.each(['not-a-guid', '12345', `${ID_1}x`, 'zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz', `{${ID_1}}`])('rejects non-GUID %j', async (value) => {
    const { calls } = mockMoovila([always(() => jsonResponse({}))]);
    const res = await getDefaultToolset().dispatch('moovila_tasks_get', { taskID: value });
    expect(res.isError).toBe(true);
    expect(textOf(res)).toMatch(/taskID.*GUID/);
    expect(calls).toHaveLength(0);
  });

  it('rejects a non-string id', async () => {
    const { calls } = mockMoovila([always(() => jsonResponse({}))]);
    const res = await getDefaultToolset().dispatch('moovila_users_get', { userID: 42 });
    expect(res.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('accepts upper-case GUIDs and trims whitespace', async () => {
    const { calls } = mockMoovila([always(() => jsonResponse({}))]);
    const res = await getDefaultToolset().dispatch('moovila_phases_get', { phaseID: `  ${ID_1.toUpperCase()} ` });
    expect(res.isError, textOf(res)).toBeFalsy();
    expect(calls[0].url.pathname).toBe(`/PublicAPI/Report/Phase/${ID_1.toUpperCase()}`);
  });

  it('pathSegment percent-encodes reserved characters so they stay inside one segment', () => {
    expect(pathSegment('ws 1?x=1#frag', 'id')).toBe('ws%201%3Fx%3D1%23frag');
    expect(pathSegment('user&2', 'id')).toBe('user%262');
  });

  it('the GUID query parameter is validated the same way', async () => {
    const { calls } = mockMoovila([always(() => jsonResponse([]))]);
    const res = await getDefaultToolset().dispatch('moovila_tasks_list_for_project', { projectID: `${ID_1}&limit=100000` });
    expect(res.isError).toBe(true);
    expect(textOf(res)).toMatch(/projectID/);
    expect(calls).toHaveLength(0);
  });
});

describe('arguments', () => {
  it.each([['moovila_projects_list', 101], ['moovila_projects_list', 999_999], ['moovila_users_list', '5000']] as const)(
    '%s rejects limit %j above MAX_LIMIT instead of silently capping it (a capped page would look like the last one)',
    async (tool, limit) => {
      const { calls } = mockMoovila([always(() => jsonResponse([]))]);
      const res = await getDefaultToolset().dispatch(tool, { limit });
      expect(res.isError).toBe(true);
      expect(textOf(res)).toContain(`at most ${MAX_LIMIT}`);
      expect(calls).toHaveLength(0);
    },
  );

  it('accepts limit = MAX_LIMIT', async () => {
    const { calls } = mockMoovila([always(() => jsonResponse([]))]);
    await getDefaultToolset().dispatch('moovila_projects_list', { limit: MAX_LIMIT });
    expect(calls[0].url.searchParams.get('limit')).toBe(String(MAX_LIMIT));
  });

  it('always sends an explicit limit (DEFAULT_LIMIT when omitted) so the model knows the page size; nothing else is defaulted', async () => {
    const { calls } = mockMoovila([always(() => jsonResponse([]))]);
    await getDefaultToolset().dispatch('moovila_time_entries_list', {});
    expect(calls[0].url.search).toBe(`?limit=${DEFAULT_LIMIT}`);
    const schema = getDefaultToolset().tools.find((t) => t.name === 'moovila_time_entries_list')!.inputSchema.properties!.limit;
    expect(schema).toMatchObject({ type: 'integer', minimum: 1, maximum: MAX_LIMIT, default: DEFAULT_LIMIT });
  });

  it.each([
    ['moovila_projects_list', { limit: 0 }],
    ['moovila_projects_list', { limit: -5 }],
    ['moovila_projects_list', { limit: 'ten' }],
    ['moovila_projects_list', { limit: 1.5 }],
    ['moovila_projects_list', { offset: -1 }],
    ['moovila_projects_list', { offset: 3_000_000_000 }],
    ['moovila_projects_list', { lastChangedDate: 'yesterday' }],
    ['moovila_projects_list', { lastChangedDate: '2026-13-45T99:00:00Z' }],
    ['moovila_projects_list', { lastChangedDate: '2026-10-01T00:00:00Z&limit=5' }],
    // No zone: ASP.NET binds these as DateTimeKind.Unspecified, which the server may read as its local time.
    ['moovila_projects_list', { lastChangedDate: '2026-10-01' }],
    ['moovila_projects_list', { lastChangedDate: '2026-10-01T08:30:15' }],
    ['moovila_projects_list', { lastChangedDate: 20261001 }],
    ['moovila_tasks_list_for_project', {}],
    ['moovila_tasks_list_for_project', { projectID: 'abc' }],
  ] as const)('%s rejects %j before calling upstream', async (tool, args) => {
    const { calls } = mockMoovila([always(() => jsonResponse([]))]);
    const res = await getDefaultToolset().dispatch(tool, args);
    expect(res.isError, `${tool} ${JSON.stringify(args)}`).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it.each(['2026-10-01T00:00:00Z', '2026-10-01T08:30:15.123+02:00', '2026-10-01T08:30-05:00'])('accepts date-time %j', async (value) => {
    const { calls } = mockMoovila([always(() => jsonResponse([]))]);
    const res = await getDefaultToolset().dispatch('moovila_tasks_list', { lastChangedDate: value });
    expect(res.isError, textOf(res)).toBeFalsy();
    expect(calls[0].url.searchParams.get('lastChangedDate')).toBe(value);
  });

  it('drops undeclared arguments', async () => {
    const { calls } = mockMoovila([always(() => jsonResponse({ id: ID_1 }))]);
    await getDefaultToolset().dispatch('moovila_users_get', { userID: ID_1, path: '/Security/OAuth/token', baseUrl: 'https://evil.example.net', limit: 5 });
    expect(calls[0].url.origin).toBe(API_BASE);
    expect(calls[0].url.pathname).toBe(`/PublicAPI/Report/User/${ID_1}`);
    expect(calls[0].url.search).toBe('');
  });
});

describe('pagination passthrough', () => {
  it('passes offset and limit through unchanged and returns the page exactly as the vendor sent it', async () => {
    const page = [{ id: ID_1, firstName: 'Ada', lastName: 'Lovelace', emailAddress: 'ada@example.com', active: true }];
    const { calls } = mockMoovila([always(() => jsonResponse(page))]);
    const res = await getDefaultToolset().dispatch('moovila_users_list', { offset: 300, limit: 1 });
    expect(JSON.parse(textOf(res))).toEqual(page);
    expect(calls[0].url.searchParams.get('offset')).toBe('300');
    expect(calls[0].url.searchParams.get('limit')).toBe('1');
  });

  it('accepts offset 0 (the vendor default) explicitly', async () => {
    const { calls } = mockMoovila([always(() => jsonResponse([]))]);
    await getDefaultToolset().dispatch('moovila_phases_list', { offset: 0 });
    expect(calls[0].url.search).toBe(`?offset=0&limit=${DEFAULT_LIMIT}`);
  });

  it('does not auto-page even when a full page comes back', async () => {
    const full = Array.from({ length: 100 }, (_, i) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}` }));
    const { calls } = mockMoovila([always(() => jsonResponse(full))]);
    await getDefaultToolset().dispatch('moovila_tasks_list', {});
    expect(calls).toHaveLength(1);
  });
});

/** A record with every field of the spec's Project schema filled with plausible values (about 2 KB serialized). */
function specProject(i: number) {
  const guidFor = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-${String(i).padStart(12, '0')}`;
  const ref = (n: number, name: string) => ({ id: guidFor(n), name });
  const coded = (n: number, name: string) => ({ id: guidFor(n), code: `C-${n}`, name });
  const when = '2026-10-01T08:30:15.123Z';
  return {
    id: guidFor(1), enterpriseID: guidFor(2), name: `Contoso Ltd - Microsoft 365 tenant migration, phase ${i}`, isInactive: false, isTemplate: false,
    templateProjectID: guidFor(3), ownerUser: ref(4, 'Ada Lovelace'), createdDate: when, createdByUser: ref(5, 'Grace Hopper'),
    updatedDate: when, updatedByUser: ref(6, 'Katherine Johnson'), program: coded(7, 'Managed Services Onboarding'),
    category: coded(8, 'Cloud Migration'), stage: coded(9, 'Execution'), product: coded(10, 'Microsoft 365 Business Premium'),
    organization: ref(11, 'Contoso Ltd (Customer)'), isComplete: false, startDate: when, dueDate: when, refNum: `PRJ-2026-${i}`,
    status: { code: 2, name: 'In Progress' }, customStatusGroup: ref(12, 'Standard Project Statuses'), customStatus: ref(13, 'Waiting on Customer'),
    defaultTaskCustomStatusGroup: ref(14, 'Standard Task Statuses'), priority: { code: 3, name: 'High' }, projectValue: 48250.75,
    customer: ref(15, 'Contoso Ltd'), opportunity: ref(16, 'Contoso FY27 cloud expansion'), partner: ref(17, 'Fabrikam Distribution'),
    revenueType: { code: 1, name: 'Fixed Fee' }, prevailingWageID: guidFor(18), rpaxScore: 87, rpaxCalculatedDate: when, forecastDate: when,
    enterpriseGUID: guidFor(19), isDeleted: false,
  };
}

describe('realistic page sizes (records shaped like the spec schemas)', () => {
  it('a default-size page of Project records fits the output cap complete and valid', async () => {
    const page = Array.from({ length: DEFAULT_LIMIT }, (_, i) => specProject(i));
    mockMoovila([always(() => jsonResponse(page))]);
    const text = textOf(await getDefaultToolset().dispatch('moovila_projects_list', {}));
    expect(JSON.parse(text)).toEqual(page);
  });

  it('a 100-record Project page is cut on a record boundary and tells the model exactly where to resume', async () => {
    const page = Array.from({ length: MAX_LIMIT }, (_, i) => specProject(i));
    mockMoovila([always(() => jsonResponse(page))]);
    const text = textOf(await getDefaultToolset().dispatch('moovila_projects_list', { offset: 200, limit: MAX_LIMIT }));
    const [json, note] = text.split('\n\n');
    const shown = JSON.parse(json) as unknown[];
    expect(shown).toEqual(page.slice(0, shown.length));
    expect(shown.length).toBeLessThan(MAX_LIMIT);
    expect(note).toContain(`showing the first ${shown.length} of ${MAX_LIMIT} records`);
    expect(note).toContain(`offset + ${shown.length}`);
  });
});
