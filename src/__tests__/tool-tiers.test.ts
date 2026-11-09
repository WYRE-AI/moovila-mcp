import { describe, expect, it } from 'vitest';
import { DEFAULT_TIERS, narrowTiers, parseToolTiers } from '../config.js';
import { ALL_TOOL_DEFS, buildToolset, pickDeclaredArgs } from '../tools/index.js';
import { textOf } from './helpers.js';

describe('tool tiers', () => {
  it('exposes exactly 19 tools, all read tier, all read-only annotated', () => {
    expect(ALL_TOOL_DEFS).toHaveLength(19);
    for (const d of ALL_TOOL_DEFS) {
      expect(d.tier, d.tool.name).toBe('read');
      expect(d.tool.annotations, d.tool.name).toMatchObject({ readOnlyHint: true, destructiveHint: false, idempotentHint: true });
    }
  });

  it('names are unique and follow moovila_<area>_<action>', () => {
    const names = ALL_TOOL_DEFS.map((d) => d.tool.name);
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) expect(n).toMatch(/^moovila_[a-z_]+_(list|get|list_for_project)$/);
  });

  it('defaults to read', () => {
    expect([...DEFAULT_TIERS]).toEqual(['read']);
    expect([...parseToolTiers(undefined)]).toEqual(['read']);
    expect([...parseToolTiers('  ')]).toEqual(['read']);
    expect(buildToolset(parseToolTiers(undefined)).tools).toHaveLength(19);
  });

  it('rejects unknown tier names loudly', () => {
    expect(() => parseToolTiers('read,write')).toThrow(/Invalid MOOVILA_TOOL_TIERS/);
  });

  it('the tier header can only narrow; empty narrows to nothing', () => {
    const configured = parseToolTiers('read');
    expect([...narrowTiers(configured, undefined)]).toEqual(['read']);
    expect([...narrowTiers(configured, 'read,admin')]).toEqual(['read']);
    expect([...narrowTiers(configured, '')]).toEqual([]);
    expect([...narrowTiers(configured, 'write')]).toEqual([]);
    const empty = buildToolset(narrowTiers(configured, ''));
    expect(empty.tools).toEqual([]);
  });

  it('a tool outside the enabled tiers is indistinguishable from an unknown one', async () => {
    const res = await buildToolset(new Set()).dispatch('moovila_projects_list', {});
    expect(res.isError).toBe(true);
    expect(textOf(res)).toBe('Error: Unknown tool: moovila_projects_list');
  });

  it('the deprecated ResourceType tools say so and point to LaborType', () => {
    for (const name of ['moovila_resource_types_list', 'moovila_resource_types_get']) {
      const tool = ALL_TOOL_DEFS.find((d) => d.tool.name === name)!.tool;
      expect(tool.description, name).toMatch(/deprecated/i);
      expect(tool.description, name).toMatch(/moovila_labor_types_/);
    }
  });

  it('list tools explain offset/limit paging so a model can page by itself', () => {
    for (const d of ALL_TOOL_DEFS) {
      const props = d.tool.inputSchema.properties ?? {};
      // Resume from the records actually returned, not offset + limit: output can be cut on a record boundary.
      if ('offset' in props) expect((props.offset as { description: string }).description, d.tool.name).toMatch(/offset \+ the number of records returned/);
    }
  });
});

describe('argument forwarding', () => {
  it('drops undeclared arguments before the handler runs', () => {
    const tool = ALL_TOOL_DEFS.find((d) => d.tool.name === 'moovila_users_get')!.tool;
    expect(pickDeclaredArgs(tool, { userID: 'u', baseUrl: 'https://evil.example.net', extra: 2 })).toEqual({ userID: 'u' });
    expect(pickDeclaredArgs(tool, ['nope'])).toEqual({});
  });
});
