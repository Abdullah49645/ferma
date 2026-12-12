import { ApiError, enc, type ProductClient } from '../atlassian/client';
import type { DemoWeekend, Fault } from '../domain/types';
import { generateDemoWeekend } from '../demo/generateWeekend';
import { FERMA_ID, OBJECT_TYPES, SCHEMA, type AttrDef, type ObjectTypeName } from './assetsModel';

/**
 * "Load demo weekend": creates the Ferma Assets schema and a JSM project, then seeds Meridian Racing.
 * Runs as a sequence of short steps (each well inside the resolver time limit). The UI calls runSeedStep
 * until it reports done. Every step is idempotent: it finds what already exists before creating anything.
 */

export const PROJECT = { key: 'FERMA', name: 'Ferma Faults' };

/** JSM templates to try, most suitable first. Template availability varies by site and plan. */
export const PROJECT_TEMPLATES = [
  'com.atlassian.servicedesk:simplified-general-service-desk-it',
  'com.atlassian.servicedesk:simplified-it-service-management',
  'com.atlassian.servicedesk:simplified-internal-service-desk',
  'com.atlassian.servicedesk:simplified-blank-project-it',
  'com.atlassian.servicedesk:next-gen-it-service-desk',
];

/** Request types that fit a car fault, best first. */
const REQUEST_TYPE_PREFERENCE = [/fault/i, /broken hardware/i, /problem/i, /incident/i, /report/i, /issue/i, /help/i];

export const STEPS = ['schema', 'types', 'chassis', 'partTypes', 'cars', 'parts', 'project', 'requests', 'store'] as const;
export type StepName = (typeof STEPS)[number];

export interface SeedState {
  version: 1;
  completed: StepName[];
  workspaceId?: string;
  schemaId?: string;
  typeIds: Partial<Record<ObjectTypeName, string>>;
  /** objectTypeName -> attribute name -> attribute id (includes the built-in "Name"). */
  attrIds: Partial<Record<ObjectTypeName, Record<string, string>>>;
  /** Ferma id (e.g. "car-23", "pa-034") -> Assets object key (e.g. "FERMA-12"). */
  objectKeys: Record<string, string>;
  serviceDeskId?: string;
  /** Key of the JSM project faults go to (FERMA when the seeder created it, or an admin-made Ferma project). */
  projectKey?: string;
  requestTypeId?: string;
  /** Ferma fault id -> JSM issue key. */
  faultIssues: Record<string, string>;
  /** Project creation: which template to try next, and whether FERMA was created by this seeder. */
  templateIndex?: number;
  createdProjectWithTemplate?: string;
  projectChecks?: number;
  lastError?: string;
}

export interface SeedDeps {
  /** Calls made as the app (Assets, reads). */
  app: ProductClient;
  /** Calls made as the clicking admin, used when the app identity is not allowed (project lead, requests). */
  user: ProductClient;
  accountId: string;
  load(): Promise<SeedState | undefined>;
  save(state: SeedState): Promise<void>;
  saveWeekend(weekend: DemoWeekend): Promise<void>;
}

export interface StepResult {
  done: boolean;
  step: StepName | null;
  completed: number;
  total: number;
  message: string;
}

export const emptyState = (): SeedState => ({ version: 1, completed: [], typeIds: {}, attrIds: {}, objectKeys: {}, faultIssues: {} });

const assetsBase = (s: SeedState) => `/jsm/assets/workspace/${enc(s.workspaceId!)}/v1`;

export async function runSeedStep(deps: SeedDeps, weekend: DemoWeekend = generateDemoWeekend()): Promise<StepResult> {
  const state = (await deps.load()) ?? emptyState();
  const step = STEPS.find((s) => !state.completed.includes(s)) ?? null;
  if (!step) return { done: true, step: null, completed: STEPS.length, total: STEPS.length, message: 'Demo weekend loaded.' };
  try {
    const outcome = await STEP_IMPL[step](deps, state, weekend);
    if (typeof outcome !== 'string') {
      // Not finished yet (e.g. waiting for JSM to provision a project): keep the step open, the UI calls again.
      state.lastError = undefined;
      await deps.save(state);
      return { done: false, step, completed: state.completed.length, total: STEPS.length, message: outcome.pending };
    }
    const message = outcome;
    state.completed.push(step);
    state.lastError = undefined;
    await deps.save(state);
    const done = state.completed.length === STEPS.length;
    return { done, step, completed: state.completed.length, total: STEPS.length, message };
  } catch (e) {
    state.lastError = e instanceof Error ? e.message : String(e);
    await deps.save(state);
    throw e;
  }
}

type StepImpl = (deps: SeedDeps, state: SeedState, weekend: DemoWeekend) => Promise<string | { pending: string }>;

const STEP_IMPL: Record<StepName, StepImpl> = {
  async schema({ app }, state) {
    const ws = await app.request<{ values: { workspaceId: string }[] }>('GET', '/rest/servicedeskapi/assets/workspace');
    if (!ws.values?.length) throw new Error('Assets is not available on this site. Ferma needs Jira Service Management with Assets.');
    state.workspaceId = ws.values[0].workspaceId;
    const list = await app.request<{ values: { id: string; objectSchemaKey: string }[] }>('GET', `${assetsBase(state)}/objectschema/list`);
    const existing = list.values.find((s) => s.objectSchemaKey === SCHEMA.key);
    if (existing) {
      state.schemaId = existing.id;
      return 'Found the Ferma Assets schema.';
    }
    const created = await app.request<{ id: string }>('POST', `${assetsBase(state)}/objectschema/create`, {
      name: SCHEMA.name,
      objectSchemaKey: SCHEMA.key,
      description: SCHEMA.description,
    });
    state.schemaId = created.id;
    return 'Created the Ferma Assets schema.';
  },

  async types({ app }, state) {
    const base = assetsBase(state);
    const existingTypes = await app.request<{ id: string; name: string; icon?: { id: string } }[]>(
      'GET',
      `${base}/objectschema/${enc(state.schemaId!)}/objecttypes/flat`,
    );
    const icons = await loadIcons(app, state);
    const iconFor = (hints: string[]) =>
      (hints.map((h) => icons.find((i) => i.name.toLowerCase() === h.toLowerCase())).find(Boolean) ?? icons[0]).id;
    const refTypeId = await loadReferenceTypeId(app, state);

    for (const def of OBJECT_TYPES) {
      let typeId = existingTypes.find((t) => t.name === def.name)?.id;
      if (!typeId) {
        const t = await app.request<{ id: string }>('POST', `${base}/objecttype/create`, {
          name: def.name,
          description: def.description,
          iconId: iconFor(def.iconHint),
          objectSchemaId: state.schemaId,
          inherited: false,
          abstractObjectType: false,
        });
        typeId = t.id;
      }
      state.typeIds[def.name] = typeId;
      const attrs = await app.request<{ id: string; name: string }[]>('GET', `${base}/objecttype/${enc(typeId)}/attributes`);
      const ids: Record<string, string> = Object.fromEntries(attrs.map((a) => [a.name, a.id]));
      for (const attr of def.attributes) {
        if (ids[attr.name]) continue;
        const created = await app.request<{ id: string }>('POST', `${base}/objecttypeattribute/${enc(typeId)}`, attributeBody(attr, state, refTypeId));
        ids[attr.name] = created.id;
      }
      state.attrIds[def.name] = ids;
    }
    return 'Created object types Chassis, Car, Part Type and Part.';
  },

  async chassis(deps, state, w) {
    await upsertObjects(deps.app, state, 'Chassis', w.chassis.map((c) => ({
      fermaId: c.id,
      name: `Chassis ${c.serial}`,
      values: { Serial: c.serial, Role: c.role },
    })));
    return `Seeded ${w.chassis.length} chassis.`;
  },

  async partTypes(deps, state, w) {
    await upsertObjects(deps.app, state, 'Part Type', w.partTypes.map((p) => ({
      fermaId: p.id,
      name: p.name,
      values: { 'Part number': p.partNumber, Area: p.area },
    })));
    return `Seeded ${w.partTypes.length} part types.`;
  },

  async cars(deps, state, w) {
    await upsertObjects(deps.app, state, 'Car', w.cars.map((c) => ({
      fermaId: c.id,
      name: `Car ${c.number}`,
      values: { 'Car number': String(c.number), Chassis: state.objectKeys[c.chassisId] },
    })));
    return 'Seeded cars 2 and 23.';
  },

  async parts(deps, state, w) {
    const typeName = (id: string) => w.partTypes.find((p) => p.id === id)!.name;
    await upsertObjects(deps.app, state, 'Part', w.parts.map((p) => ({
      fermaId: p.id,
      name: `${typeName(p.partTypeId)} ${p.serial}`,
      values: {
        Serial: p.serial,
        'Part type': state.objectKeys[p.partTypeId],
        'Installed on': p.installedOnCarId ? state.objectKeys[p.installedOnCarId] : undefined,
        Location: p.location,
        'Available at': p.availableAt,
        'Cover for': p.coverForCarId ? state.objectKeys[p.coverForCarId] : undefined,
      },
    })));
    return `Seeded ${w.parts.length} parts (${w.parts.filter((p) => !p.installedOnCarId).length} spares).`;
  },

  async project({ app, user, accountId }, state) {
    const desk = await findServiceDesk(app, user);
    if (desk) {
      state.serviceDeskId = desk.id;
      state.projectKey = desk.projectKey;
      const types = await app.request<{ values: { id: string; name: string }[] }>(
        'GET',
        `/rest/servicedeskapi/servicedesk/${enc(desk.id)}/requesttype?limit=100`,
      );
      if (!types.values.length) return { pending: `Waiting for JSM to set up request types in ${desk.projectKey}…` };
      const preferred =
        REQUEST_TYPE_PREFERENCE.map((re) => types.values.find((t) => re.test(t.name))).find(Boolean) ?? types.values[0];
      state.requestTypeId = preferred.id;
      return `JSM project ${desk.projectKey} ready; faults use request type "${preferred.name}".`;
    }

    const existing = await getProject(app, user);
    if (existing && !state.createdProjectWithTemplate) {
      throw new Error(
        `A project with key ${PROJECT.key} already exists and is not a JSM service project. Rename its key, or delete it, then load the demo again.`,
      );
    }
    if (existing && state.createdProjectWithTemplate) {
      // JSM provisions a new service project asynchronously; give it a few calls before giving up on this template.
      state.projectChecks = (state.projectChecks ?? 0) + 1;
      if (state.projectChecks < 4) return { pending: `Setting up JSM project ${PROJECT.key}…` };
      // This template made a project without a service desk. Move our own broken project to the trash (recoverable) and try the next.
      await deleteProjectToTrash(app, user);
      state.templateIndex = (state.templateIndex ?? 0) + 1;
      state.createdProjectWithTemplate = undefined;
      state.projectChecks = 0;
      return { pending: 'Template did not produce a service project; trying another.' };
    }

    const index = state.templateIndex ?? 0;
    const template = PROJECT_TEMPLATES[index];
    if (!template) throw new Error('Could not create a JSM service project on this site. Create one with key FERMA, then load the demo again.');
    try {
      await createProject(app, user, accountId, template);
    } catch (e) {
      if (e instanceof ApiError && e.status === 400) {
        state.templateIndex = index + 1;
        return { pending: 'Template not available here; trying another.' };
      }
      throw e;
    }
    state.createdProjectWithTemplate = template;
    state.projectChecks = 0;
    return { pending: `Created project ${PROJECT.key}; waiting for JSM…` };
  },

  async requests({ app, user, accountId }, state, w) {
    Object.assign(state.faultIssues, await findExistingFaultIssues(app, state.projectKey ?? PROJECT.key));
    const open = w.faults.filter((f) => f.status !== 'resolved' && !state.faultIssues[f.id]);
    for (const f of open) {
      const key = await createFaultRequest(app, user, accountId, state, w, f);
      state.faultIssues[f.id] = key;
    }
    return `Logged ${Object.keys(state.faultIssues).length} open faults in ${state.projectKey ?? PROJECT.key}.`;
  },

  async store(deps, state, w) {
    const faults = w.faults.map((f) => ({ ...f, issueKey: state.faultIssues[f.id] ?? null }));
    await deps.saveWeekend({ ...w, faults });
    return 'Saved the weekend, templates and duration history.';
  },
};

/** Global icons; if the site refuses that endpoint, borrow icons used by object types in any schema. */
async function loadIcons(app: ProductClient, state: SeedState): Promise<{ id: string; name: string }[]> {
  const base = assetsBase(state);
  try {
    const icons = await app.request<{ id: string; name: string }[]>('GET', `${base}/icon/global`);
    if (icons.length) return icons;
  } catch (e) {
    if (!(e instanceof ApiError && (e.status === 401 || e.status === 403))) throw e;
  }
  const schemas = await app.request<{ values: { id: string }[] }>('GET', `${base}/objectschema/list`);
  for (const schema of schemas.values) {
    const types = await app.request<{ icon?: { id: string; name: string } }[]>('GET', `${base}/objectschema/${enc(schema.id)}/objecttypes/flat`);
    const found = types.map((t) => t.icon).filter((i): i is { id: string; name: string } => !!i?.id);
    if (found.length) return found;
  }
  throw new Error('No Assets icons are available to create object types.');
}

/** A reference type for reference attributes. Falls back to one used by an existing reference attribute. */
async function loadReferenceTypeId(app: ProductClient, state: SeedState): Promise<string | undefined> {
  const base = assetsBase(state);
  try {
    const refTypes = await app.request<{ id: string; name: string }[]>('GET', `${base}/config/referencetype`);
    if (refTypes.length) return (refTypes.find((r) => /dependen|link|reference/i.test(r.name)) ?? refTypes[0]).id;
  } catch (e) {
    if (!(e instanceof ApiError && (e.status === 401 || e.status === 403))) throw e;
  }
  const schemas = await app.request<{ values: { id: string }[] }>('GET', `${base}/objectschema/list`);
  for (const schema of schemas.values) {
    const types = await app.request<{ id: string }[]>('GET', `${base}/objectschema/${enc(schema.id)}/objecttypes/flat`);
    for (const t of types.slice(0, 10)) {
      const attrs = await app.request<{ referenceType?: { id: string } }[]>('GET', `${base}/objecttype/${enc(t.id)}/attributes`);
      const ref = attrs.find((a) => a.referenceType?.id)?.referenceType?.id;
      if (ref) return ref;
    }
  }
  return undefined;
}

function attributeBody(attr: AttrDef, state: SeedState, refTypeId: string | undefined) {
  switch (attr.kind) {
    case 'text':
      return { name: attr.name, type: 0, defaultTypeId: 0 };
    case 'integer':
      return { name: attr.name, type: 0, defaultTypeId: 1 };
    case 'datetime':
      return { name: attr.name, type: 0, defaultTypeId: 6 };
    case 'ref': {
      const target = state.typeIds[attr.to];
      if (!target) throw new Error(`Object type ${attr.to} must exist before ${attr.name}.`);
      return { name: attr.name, type: 1, typeValue: target, ...(refTypeId ? { additionalValue: refTypeId } : {}), minimumCardinality: 0, maximumCardinality: 1 };
    }
  }
}

interface ObjectSpec {
  fermaId: string;
  name: string;
  values: Record<string, string | undefined>;
}

/** Creates objects of one type that do not exist yet (matched by "Ferma ID"), recording their keys. */
async function upsertObjects(app: ProductClient, state: SeedState, typeName: ObjectTypeName, specs: ObjectSpec[]) {
  const base = assetsBase(state);
  const typeId = state.typeIds[typeName]!;
  const attrIds = state.attrIds[typeName]!;
  const existing = await findObjectsByFermaId(app, state, typeName);
  Object.assign(state.objectKeys, existing);
  const missing = specs.filter((s) => !state.objectKeys[s.fermaId]);
  // Small batches keep each step fast without flooding the API.
  for (let i = 0; i < missing.length; i += 5) {
    const batch = missing.slice(i, i + 5);
    const created = await Promise.all(
      batch.map((s) =>
        app.request<{ objectKey: string }>('POST', `${base}/object/create`, {
          objectTypeId: typeId,
          attributes: [
            ['Name', s.name] as const,
            [FERMA_ID, s.fermaId] as const,
            ...Object.entries(s.values),
          ]
            .filter((entry): entry is [string, string] => entry[1] !== undefined && entry[1] !== '')
            .map(([name, value]) => {
              const id = attrIds[name];
              if (!id) throw new Error(`Attribute "${name}" missing on ${typeName}.`);
              return { objectTypeAttributeId: id, objectAttributeValues: [{ value }] };
            }),
        }),
      ),
    );
    batch.forEach((s, k) => (state.objectKeys[s.fermaId] = created[k].objectKey));
  }
}

async function findObjectsByFermaId(app: ProductClient, state: SeedState, typeName: ObjectTypeName): Promise<Record<string, string>> {
  const fermaAttrId = state.attrIds[typeName]![FERMA_ID];
  const found: Record<string, string> = {};
  for (let startAt = 0; ; startAt += 100) {
    const page = await app.request<{
      values: { objectKey: string; attributes: { objectTypeAttributeId: string; objectAttributeValues: { value?: string }[] }[] }[];
      isLast?: boolean;
    }>('POST', `${assetsBase(state)}/object/aql?startAt=${startAt}&maxResults=100&includeAttributes=true`, {
      qlQuery: `objectSchemaId = ${state.schemaId} AND objectTypeId = ${state.typeIds[typeName]}`,
    });
    for (const o of page.values ?? []) {
      const v = o.attributes.find((a) => a.objectTypeAttributeId === fermaAttrId)?.objectAttributeValues[0]?.value;
      if (v) found[v] = o.objectKey;
    }
    if (page.isLast !== false || !page.values?.length) return found;
  }
}

/** Fault requests already in JSM, found by the indexed "ferma" issue property (manifest jira:entityProperty). */
async function findExistingFaultIssues(app: ProductClient, projectKey: string): Promise<Record<string, string>> {
  const jql = `project = ${projectKey} AND issue.property[ferma].faultId IS NOT EMPTY`;
  const res = await app.request<{ issues?: { key: string; properties?: { ferma?: { faultId?: string } } }[] }>(
    'GET',
    `/rest/api/3/search/jql?jql=${enc(jql)}&fields=summary&properties=ferma&maxResults=100`,
  );
  const found: Record<string, string> = {};
  for (const issue of res.issues ?? []) {
    const faultId = issue.properties?.ferma?.faultId;
    if (faultId) found[faultId] = issue.key;
  }
  return found;
}

/** The Ferma service project: key FERMA, or one an admin made with a name starting "Ferma" (e.g. key FRM). */
export function pickFermaDesk<T extends { projectKey: string; projectName?: string }>(desks: T[]): T | undefined {
  return desks.find((d) => d.projectKey === PROJECT.key) ?? desks.find((d) => /^ferma\b/i.test(d.projectName ?? ''));
}

async function findServiceDesk(app: ProductClient, user: ProductClient): Promise<{ id: string; projectKey: string } | undefined> {
  for (const client of [app, user]) {
    try {
      const desks = await client.request<{ values: { id: string; projectKey: string; projectName?: string }[] }>(
        'GET',
        '/rest/servicedeskapi/servicedesk?limit=100',
      );
      const desk = pickFermaDesk(desks.values);
      if (desk) return desk;
    } catch (e) {
      if (!(e instanceof ApiError && (e.status === 401 || e.status === 403))) throw e;
    }
  }
  return undefined;
}

async function getProject(app: ProductClient, user: ProductClient): Promise<{ key: string } | undefined> {
  for (const client of [app, user]) {
    try {
      return await client.request<{ key: string }>('GET', `/rest/api/3/project/${PROJECT.key}`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) continue;
      if (!(e instanceof ApiError && (e.status === 401 || e.status === 403))) throw e;
    }
  }
  return undefined;
}

async function deleteProjectToTrash(app: ProductClient, user: ProductClient) {
  for (const client of [app, user]) {
    try {
      await client.request('DELETE', `/rest/api/3/project/${PROJECT.key}?enableUndo=true`);
      return;
    } catch (e) {
      if (!(e instanceof ApiError && (e.status === 401 || e.status === 403))) throw e;
    }
  }
  throw new Error(`Could not remove the incomplete ${PROJECT.key} project.`);
}

/** Creates the project as the app, or as the clicking admin if the app identity is not allowed. */
async function createProject(app: ProductClient, user: ProductClient, accountId: string, template: string) {
  const body = {
    key: PROJECT.key,
    name: PROJECT.name,
    description: 'Car faults for Ferma repair planning (Meridian Racing demo).',
    projectTypeKey: 'service_desk',
    projectTemplateKey: template,
    leadAccountId: accountId,
    assigneeType: 'UNASSIGNED',
  };
  try {
    await app.request('POST', '/rest/api/3/project', body);
  } catch (e) {
    if (!(e instanceof ApiError && (e.status === 401 || e.status === 403))) throw e;
    await user.request('POST', '/rest/api/3/project', body);
  }
}

function faultDescription(w: DemoWeekend, f: Fault, state: SeedState): string {
  const car = w.cars.find((c) => c.id === f.carId)!;
  const part = w.parts.find((p) => p.id === f.partAssetId)!;
  const type = w.faultTypes.find((t) => t.id === f.faultTypeId)!;
  return [
    f.summary,
    '',
    `Car: ${car.number}`,
    `Part: ${part.serial} (Assets ${state.objectKeys[part.id] ?? 'not linked'})`,
    `Fault type: ${type.name}`,
    `Severity: ${f.severity}`,
    `Cause: ${f.cause.replace('_', ' ')}`,
  ].join('\n');
}

async function createFaultRequest(
  app: ProductClient,
  user: ProductClient,
  accountId: string,
  state: SeedState,
  w: DemoWeekend,
  f: Fault,
): Promise<string> {
  const car = w.cars.find((c) => c.id === f.carId)!;
  const body = {
    serviceDeskId: state.serviceDeskId,
    requestTypeId: state.requestTypeId,
    requestFieldValues: { summary: `Car ${car.number}: ${f.summary}`, description: faultDescription(w, f, state) },
  };
  let issueKey: string;
  try {
    issueKey = (await app.request<{ issueKey: string }>('POST', '/rest/servicedeskapi/request', { ...body, raiseOnBehalfOf: accountId })).issueKey;
  } catch (e) {
    if (!(e instanceof ApiError && [400, 401, 403].includes(e.status))) throw e;
    issueKey = (await user.request<{ issueKey: string }>('POST', '/rest/servicedeskapi/request', body)).issueKey;
  }
  // Machine-readable link from the request to Ferma's data and the Assets part.
  await app.request('PUT', `/rest/api/3/issue/${enc(issueKey)}/properties/ferma`, {
    faultId: f.id,
    carId: f.carId,
    partAssetId: f.partAssetId,
    partObjectKey: state.objectKeys[f.partAssetId] ?? null,
    faultTypeId: f.faultTypeId,
    severity: f.severity,
    cause: f.cause,
  });
  return issueKey;
}
