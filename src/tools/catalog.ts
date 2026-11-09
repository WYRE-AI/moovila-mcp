/**
 * The 19 endpoints in Moovila's published OpenAPI spec ("PublicAPI API" v1,
 * build 0.1.69.0, https://api.moovila.com/PublicAPI/swagger/v1/swagger.json),
 * one tool each. Every endpoint in the spec is a GET, so every tool is read
 * tier. Parameter names are the spec's own; review changes against the spec
 * line by line.
 */
import { endpointTool, type Endpoint, type Param } from './endpoint.js';
import type { ToolDef } from './types.js';

// ---- shared parameters ----------------------------------------------------

/**
 * The spec gives limit a default of 100 and no maximum. Until a real tenant
 * confirms a larger page is safe, 100 is the maximum, and a larger value is
 * rejected (a silently capped page would look like the last page).
 */
export const MAX_LIMIT = 100;

/**
 * Always sent, so the model knows the page size. Spec-shaped Project records
 * are about 2 KB, so 20 of them fit the 60,000-character output cap; anything
 * larger is cut on a record boundary with an exact resume offset.
 */
export const DEFAULT_LIMIT = 20;

const offset: Param = {
  type: 'integer',
  minimum: 0,
  description:
    'Number of records to skip (default 0). For the next page, pass offset + the number of records returned. A page with fewer records than limit, and no truncation note, is the last one.',
};
const limit: Param = {
  type: 'integer',
  minimum: 1,
  maximum: MAX_LIMIT,
  default: DEFAULT_LIMIT,
  description: `Records per page (1-${MAX_LIMIT}, default ${DEFAULT_LIMIT}).`,
};
const lastChangedDate: Param = {
  type: 'date-time',
  description: 'Only records changed since this time (ISO 8601 date-time with Z or a UTC offset, e.g. 2026-10-01T00:00:00Z). Use it for incremental syncs.',
};

const paged = { offset, limit };
const incremental = { lastChangedDate, offset, limit };

const SMART_CONSTRUCTION = (fields: string) => `Fields ${fields} are only populated for Moovila Smart Construction tenants.`;

// ---- endpoints ------------------------------------------------------------

const ENDPOINTS: Endpoint[] = [
  {
    name: 'moovila_projects_list',
    description: `List projects across the MSP's customers: owner, organization (customer), stage, status, dates, and completion. ${SMART_CONSTRUCTION('prevailingWageID')}`,
    path: '/PublicAPI/Report/Project',
    query: incremental,
  },
  {
    name: 'moovila_projects_get',
    description: `Get one project by ID. ${SMART_CONSTRUCTION('prevailingWageID')}`,
    path: '/PublicAPI/Report/Project/{projectID}',
    pathParams: { projectID: 'Project ID (GUID), e.g. from moovila_projects_list.' },
  },
  {
    name: 'moovila_project_budgets_list',
    description: 'List project budget lines: budget method, category, cost code, quantity, unit cost, total budget amount, allocated vs unallocated cost, and percentage committed. Use it for project profitability across customers.',
    path: '/PublicAPI/Report/ProjectBudget',
    query: incremental,
  },
  {
    name: 'moovila_project_budgets_get',
    description: 'Get the budget lines for one project.',
    path: '/PublicAPI/Report/ProjectBudget/{projectID}',
    pathParams: { projectID: 'Project ID (GUID).' },
  },
  {
    name: 'moovila_phases_list',
    description: 'List project phases across all projects.',
    path: '/PublicAPI/Report/Phase',
    query: incremental,
  },
  {
    name: 'moovila_phases_get',
    description: 'Get one project phase by ID.',
    path: '/PublicAPI/Report/Phase/{phaseID}',
    pathParams: { phaseID: 'Phase ID (GUID), e.g. from moovila_phases_list.' },
  },
  {
    name: 'moovila_tasks_list',
    description: `List tasks across all projects: owner, status, priority, dates, percentage complete, budget vs actual (totalBudget, totalActual, remainingBudget), and billing/cost codes. ${SMART_CONSTRUCTION('prevailingWageID and excludePrevailingWage')}`,
    path: '/PublicAPI/Report/Task',
    query: incremental,
  },
  {
    name: 'moovila_tasks_list_for_project',
    description: `List the tasks of one project. ${SMART_CONSTRUCTION('prevailingWageID and excludePrevailingWage')}`,
    path: '/PublicAPI/Report/Task/TasksForProject',
    query: {
      projectID: { type: 'guid', required: true, description: 'Project ID (GUID). To list tasks across every project, use moovila_tasks_list.' },
      ...paged,
    },
  },
  {
    name: 'moovila_tasks_get',
    description: `Get one task by ID. ${SMART_CONSTRUCTION('prevailingWageID and excludePrevailingWage')}`,
    path: '/PublicAPI/Report/Task/{taskID}',
    pathParams: { taskID: 'Task ID (GUID), e.g. from moovila_tasks_list.' },
  },
  {
    name: 'moovila_time_entries_list',
    description: `List time entries: user, project, task, start/end time, total and billable hours, bill and pay rates, billing and cost codes, and status. Use it for labor tracking and billing reconciliation. ${SMART_CONSTRUCTION('supervisorNotes, startDistanceToProject, endDistanceToProject and totalBreakTime')}`,
    path: '/PublicAPI/Report/TimeEntry',
    query: incremental,
  },
  {
    name: 'moovila_time_entries_get',
    description: `Get one time entry by ID. ${SMART_CONSTRUCTION('supervisorNotes, startDistanceToProject, endDistanceToProject and totalBreakTime')}`,
    path: '/PublicAPI/Report/TimeEntry/{timeEntryID}',
    pathParams: { timeEntryID: 'Time entry ID (GUID), e.g. from moovila_time_entries_list.' },
  },
  {
    name: 'moovila_users_list',
    description: 'List Moovila users (resources): name, email, job title, supervisor, labor type ID, hourly cost, and active flag.',
    path: '/PublicAPI/Report/User',
    query: paged,
  },
  {
    name: 'moovila_users_get',
    description: 'Get one Moovila user (resource) by ID.',
    path: '/PublicAPI/Report/User/{userID}',
    pathParams: { userID: 'User ID (GUID), e.g. from moovila_users_list.' },
  },
  {
    name: 'moovila_products_list',
    description: 'List products (name, code, description) that projects can be associated with.',
    path: '/PublicAPI/Report/Product',
    query: paged,
  },
  {
    name: 'moovila_products_get',
    description: 'Get one product by ID.',
    path: '/PublicAPI/Report/Product/{productID}',
    pathParams: { productID: 'Product ID (GUID), e.g. from moovila_products_list.' },
  },
  {
    name: 'moovila_labor_types_list',
    description: 'List labor types (name, category, default billing rate, fully burdened cost, work targets): the lookup table behind the labor type IDs on users, tasks, and time entries. Returns the whole table; there is no paging.',
    path: '/PublicAPI/Report/LaborType',
  },
  {
    name: 'moovila_labor_types_get',
    description: 'Get one labor type by ID.',
    path: '/PublicAPI/Report/LaborType/{laborTypeID}',
    pathParams: { laborTypeID: 'Labor type ID (GUID), e.g. from moovila_labor_types_list.' },
  },
  {
    name: 'moovila_resource_types_list',
    description: 'DEPRECATED by Moovila and due to be removed: use moovila_labor_types_list instead. Lists resource types.',
    path: '/PublicAPI/Report/ResourceType',
  },
  {
    name: 'moovila_resource_types_get',
    description: 'DEPRECATED by Moovila and due to be removed: use moovila_labor_types_get instead. Gets one resource type by ID.',
    path: '/PublicAPI/Report/ResourceType/{resourceTypeID}',
    pathParams: { resourceTypeID: 'Resource type ID (GUID).' },
  },
];

export const CATALOG_TOOLS: ToolDef[] = ENDPOINTS.map(endpointTool);
