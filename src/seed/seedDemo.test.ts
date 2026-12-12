import { describe, expect, it, vi } from 'vitest';

vi.mock('@forge/api', () => ({ default: {}, assumeTrustedRoute: (p: string) => p }));

import { ApiError, type Method, type ProductClient } from '../atlassian/client';
import type { DemoWeekend } from '../domain/types';
import { generateDemoWeekend } from '../demo/generateWeekend';
import { pickFermaDesk, runSeedStep, STEPS, type SeedState } from './seedDemo';

/** In-memory stand-in for the Assets and JSM REST APIs: just enough behaviour for the seeder. */
function fakeSite(opts: { appMayCreateProject?: boolean } = {}) {
  let nextId = 100;
  const id = () => String(nextId++);
  const schemas: { id: string; objectSchemaKey: string }[] = [];
  const types: { id: string; name: string; schemaId: string }[] = [];
  const attrs: Record<string, { id: string; name: string }[]> = {};
  const objects: { objectKey: string; typeId: string; attributes: { objectTypeAttributeId: string; objectAttributeValues: { value: string }[] }[] }[] = [];
  const desks: { id: string; projectKey: string }[] = [];
  const projects: string[] = [];
  const trashed: string[] = [];
  const issues: Record<string, unknown> = {};
  const props: Record<string, unknown> = {};
  const calls: string[] = [];

  const handler = (actor: 'app' | 'user'): ProductClient => ({
    async request<T>(method: Method, path: string, body?: any): Promise<T> {
      calls.push(`${actor} ${method} ${path.split('?')[0]}`);
      const p = path.replace(/^\/jsm\/assets\/workspace\/ws-1\/v1/, '/A');
      const r = (v: unknown) => v as T;
      if (p === '/rest/servicedeskapi/assets/workspace') return r({ values: [{ workspaceId: 'ws-1' }] });
      if (p === '/A/objectschema/list') return r({ values: schemas });
      if (p === '/A/objectschema/create') { const s = { id: id(), objectSchemaKey: body.objectSchemaKey }; schemas.push(s); return r(s); }
      if (p === '/A/icon/global') return r([{ id: 'i-1', name: 'Box' }, { id: 'i-2', name: 'Car' }]);
      if (p === '/A/config/referencetype') return r([{ id: 'rt-1', name: 'Dependency' }]);
      let m = p.match(/^\/A\/objectschema\/(\w+)\/objecttypes\/flat$/);
      if (m) return r(types.filter((t) => t.schemaId === m![1]));
      if (p === '/A/objecttype/create') {
        const t = { id: id(), name: body.name, schemaId: body.objectSchemaId };
        types.push(t);
        attrs[t.id] = [{ id: id(), name: 'Key' }, { id: id(), name: 'Name' }];
        return r(t);
      }
      m = p.match(/^\/A\/objecttype\/(\w+)\/attributes$/);
      if (m) return r(attrs[m[1]]);
      m = p.match(/^\/A\/objecttypeattribute\/(\w+)$/);
      if (m) { const a = { id: id(), name: body.name }; attrs[m[1]].push(a); return r(a); }
      if (p === '/A/object/create') {
        for (const a of body.attributes) expect(a.objectAttributeValues[0].value, 'no empty attribute values').toBeTruthy();
        const o = { objectKey: `FERMA-${id()}`, typeId: String(body.objectTypeId), attributes: body.attributes };
        objects.push(o);
        return r(o);
      }
      if (p.startsWith('/A/object/aql')) {
        const typeId = body.qlQuery.match(/objectTypeId = (\w+)/)[1];
        return r({ values: objects.filter((o) => o.typeId === typeId), isLast: true });
      }
      if (p.startsWith('/rest/servicedeskapi/servicedesk?')) return r({ values: desks });
      if (p === '/rest/api/3/project') {
        if (actor === 'app' && !opts.appMayCreateProject) throw new ApiError(method, path, 403, 'no');
        if (projects.includes(body.key)) throw new ApiError(method, path, 400, 'key in use');
        // Like the real site: one template makes a project with no service desk, one is refused, others work.
        if (body.projectTemplateKey.endsWith('general-service-desk-it')) { projects.push(body.key); return r({ key: body.key }); }
        if (body.projectTemplateKey.endsWith('it-service-management')) throw new ApiError(method, path, 400, 'bad template');
        projects.push(body.key);
        desks.push({ id: '7', projectKey: body.key });
        return r({ key: body.key });
      }
      if (p.split('?')[0] === '/rest/api/3/project/FERMA') {
        if (!projects.includes('FERMA')) throw new ApiError(method, path, 404, 'none');
        if (method === 'DELETE') { trashed.push('FERMA'); projects.splice(projects.indexOf('FERMA'), 1); return r(undefined); }
        return r({ key: 'FERMA' });
      }
      if (p.startsWith('/rest/servicedeskapi/servicedesk/7/requesttype')) return r({ values: [{ id: '30', name: 'Ask a question' }, { id: '31', name: 'Report a problem' }] });
      if (p === '/rest/servicedeskapi/request') { const key = `FERMA-${Object.keys(issues).length + 1}`; issues[key] = body; return r({ issueKey: key }); }
      if (p.startsWith('/rest/api/3/search/jql')) {
        return r({ issues: Object.keys(props).map((key) => ({ key, properties: { ferma: props[key] } })) });
      }
      m = p.match(/^\/rest\/api\/3\/issue\/([\w-]+)\/properties\/ferma$/);
      if (m) { props[m[1]] = body; return r(undefined); }
      throw new Error(`fake site: unhandled ${method} ${path}`);
    },
  });

  let state: SeedState | undefined;
  let weekend: DemoWeekend | undefined;
  const deps = {
    app: handler('app'),
    user: handler('user'),
    accountId: 'acc-1',
    load: async () => (state ? structuredClone(state) : undefined),
    save: async (s: SeedState) => void (state = structuredClone(s)),
    saveWeekend: async (w: DemoWeekend) => void (weekend = w),
  };
  return { deps, calls, objects, issues, props, desks, trashed, projects, get state() { return state; }, get weekend() { return weekend; }, reset: () => (state = undefined) };
}

async function runAll(site: ReturnType<typeof fakeSite>) {
  for (let i = 0; i < 40; i++) if ((await runSeedStep(site.deps)).done) return;
  throw new Error('seeder did not finish');
}

describe('demo seeder', () => {
  const w = generateDemoWeekend();

  it('runs every step and seeds Assets, JSM and storage', async () => {
    const site = fakeSite();
    await runAll(site);
    expect(site.state!.completed).toEqual([...STEPS]);
    expect(site.objects).toHaveLength(w.chassis.length + w.partTypes.length + w.cars.length + w.parts.length);
    const open = w.faults.filter((f) => f.status !== 'resolved');
    expect(Object.keys(site.issues)).toHaveLength(open.length);
    expect(Object.keys(site.props)).toHaveLength(open.length);
    expect(site.weekend!.faults.filter((f) => f.issueKey).map((f) => f.id).sort()).toEqual(open.map((f) => f.id).sort());
  });

  it('prefers a fault-like request type and falls back to the admin to create the project', async () => {
    const site = fakeSite();
    await runAll(site);
    expect(site.state!.requestTypeId).toBe('31');
    expect(site.calls).toContain('user POST /rest/api/3/project');
  });

  it('moves its own project to the trash when a template makes no service desk, then tries the next', async () => {
    const site = fakeSite();
    await runAll(site);
    expect(site.trashed).toEqual(['FERMA']);
    expect(site.desks).toHaveLength(1);
  });

  it('refuses to touch an existing FERMA project it did not create', async () => {
    const site = fakeSite();
    site.projects.push('FERMA');
    await expect(runAll(site)).rejects.toThrow(/already exists and is not a JSM service project/);
    expect(site.trashed).toEqual([]);
  });

  it('links cars to chassis and parts to cars by Assets object key', async () => {
    const site = fakeSite();
    await runAll(site);
    const keys = site.state!.objectKeys;
    const car23 = site.objects.find((o) => o.objectKey === keys['car-23'])!;
    const values = car23.attributes.flatMap((a) => a.objectAttributeValues.map((v) => v.value));
    expect(values).toContain(keys['ch-02']);
  });

  it('creates nothing new when run again from scratch state', async () => {
    const site = fakeSite();
    await runAll(site);
    const objectCount = site.objects.length;
    const issueCount = Object.keys(site.issues).length;
    site.reset();
    await runAll(site);
    expect(site.objects).toHaveLength(objectCount);
    expect(Object.keys(site.issues)).toHaveLength(issueCount);
    expect(site.desks).toHaveLength(1);
  });

  it('reports a clear error when Assets is missing', async () => {
    const site = fakeSite();
    site.deps.app = { request: async () => ({ values: [] }) as never };
    await expect(runSeedStep(site.deps)).rejects.toThrow(/Assets is not available/);
    expect(site.state!.lastError).toMatch(/Assets/);
  });
});

import { OBJECT_TYPES } from './assetsModel';

describe('Assets model', () => {
  it('keeps object type descriptions within the Assets 70-character limit', () => {
    for (const t of OBJECT_TYPES) expect(t.description.length, t.name).toBeLessThanOrEqual(70);
  });
});

describe('Ferma project lookup', () => {
  it('prefers key FERMA, then a project named Ferma…', () => {
    expect(pickFermaDesk([{ projectKey: 'IT' }, { projectKey: 'FRM', projectName: 'Ferma Race Faults' }])?.projectKey).toBe('FRM');
    expect(pickFermaDesk([{ projectKey: 'FRM', projectName: 'Ferma Race Faults' }, { projectKey: 'FERMA' }])?.projectKey).toBe('FERMA');
    expect(pickFermaDesk([{ projectKey: 'FX', projectName: 'Fermat support' }])).toBeUndefined();
  });
});
