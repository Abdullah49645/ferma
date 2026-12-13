import { describe, expect, it, vi } from 'vitest';

vi.mock('@forge/api', () => ({ default: {}, assumeTrustedRoute: (p: string) => p }));

import { ApiError, type Method, type ProductClient } from '../atlassian/client';
import type { DemoWeekend } from '../domain/types';
import { generateDemoWeekend } from '../demo/generateWeekend';
import { ASSETS_FORBIDDEN, NeedsProjectError, pickFermaDesk, runSeedStep, STEPS, type SeedState } from './seedDemo';

/** In-memory stand-in for the Assets and JSM REST APIs: just enough behaviour for the seeder. */
function fakeSite(opts: { desks?: { id: string; projectKey: string; projectName?: string }[]; chosenKey?: string; assetsRefusesApp?: boolean; noUserToken?: boolean } = {}) {
  let nextId = 100;
  const id = () => String(nextId++);
  const schemas: { id: string; objectSchemaKey: string }[] = [];
  const types: { id: string; name: string; schemaId: string }[] = [];
  const attrs: Record<string, { id: string; name: string }[]> = {};
  const objects: { objectKey: string; typeId: string; attributes: { objectTypeAttributeId: string; objectAttributeValues: { value: string }[] }[] }[] = [];
  const desks = opts.desks ?? [{ id: '7', projectKey: 'FRM', projectName: 'Ferma Race Faults' }];
  const issues: Record<string, unknown> = {};
  const props: Record<string, unknown> = {};
  const calls: string[] = [];

  const handler = (actor: 'app' | 'user'): ProductClient => ({
    async request<T>(method: Method, path: string, body?: any): Promise<T> {
      calls.push(`${actor} ${method} ${path.split('?')[0]}`);
      if (opts.noUserToken && actor === 'user') throw new Error('Authentication Required');
      const p = path.replace(/^\/jsm\/assets\/workspace\/ws-1\/v1/, '/A');
      if (opts.assetsRefusesApp && actor === 'app' && p === '/A/objectschema/create') {
        throw new ApiError(method, path, 403, '{"errorMessages":["Sorry, you do not have permission to perform this action."]}');
      }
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
      if (/^\/rest\/servicedeskapi\/servicedesk\/\w+\/requesttype/.test(p)) return r({ values: [{ id: '30', name: 'Ask a question' }, { id: '31', name: 'Report a problem' }] });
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
    projectKey: opts.chosenKey,
    load: async () => (state ? structuredClone(state) : undefined),
    save: async (s: SeedState) => void (state = structuredClone(s)),
    saveWeekend: async (w: DemoWeekend) => void (weekend = w),
  };
  return { deps, calls, objects, issues, props, desks, get state() { return state; }, get weekend() { return weekend; }, reset: () => (state = undefined) };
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

  it('creates Assets as the admin when the site refuses the app, and stays on the admin for later steps', async () => {
    const site = fakeSite({ assetsRefusesApp: true });
    await runAll(site);
    expect(site.state!.completed).toEqual([...STEPS]);
    expect(site.state!.assetsAsUser).toBe(true);
    expect(site.calls).toContain('user POST /jsm/assets/workspace/ws-1/v1/objectschema/create');
    const afterSwitch = site.calls.slice(site.calls.indexOf('user POST /jsm/assets/workspace/ws-1/v1/objectschema/create'));
    expect(afterSwitch.filter((c) => c.startsWith('app ') && c.includes('/jsm/assets/'))).toEqual([]);
    expect(site.objects).toHaveLength(w.chassis.length + w.partTypes.length + w.cars.length + w.parts.length);
  });

  it('says how to fix Assets permissions when the app is refused and no user token is available', async () => {
    const site = fakeSite({ assetsRefusesApp: true, noUserToken: true });
    await expect(runSeedStep(site.deps)).rejects.toThrow(ASSETS_FORBIDDEN);
    expect(site.state!.assetsAsUser).toBeUndefined();
    expect(site.state!.lastError).toBe(ASSETS_FORBIDDEN);
  });

  it('goes back to the app when a saved switch to the admin no longer has a user token', async () => {
    const site = fakeSite({ noUserToken: true });
    await site.deps.save({ version: 1, completed: [], typeIds: {}, attrIds: {}, objectKeys: {}, faultIssues: {}, assetsAsUser: true });
    await runSeedStep(site.deps);
    expect(site.state!.completed).toEqual([STEPS[0]]);
    expect(site.state!.assetsAsUser).toBeUndefined();
  });

  it('prefers a fault-like request type in the Ferma project', async () => {
    const site = fakeSite();
    await runAll(site);
    expect(site.state!.requestTypeId).toBe('31');
    expect(site.state!.projectKey).toBe('FRM');
    expect(site.calls.some((c) => c.includes('/rest/api/3/project'))).toBe(false);
  });

  it('uses the project the admin picked', async () => {
    const site = fakeSite({
      desks: [{ id: '7', projectKey: 'FRM', projectName: 'Ferma Race Faults' }, { id: '8', projectKey: 'OPS', projectName: 'Garage ops' }],
      chosenKey: 'OPS',
    });
    await runAll(site);
    expect(site.state!.projectKey).toBe('OPS');
    expect(Object.values(site.issues).every((b: any) => b.serviceDeskId === '8')).toBe(true);
  });

  it('uses the only service project when there is one', async () => {
    const site = fakeSite({ desks: [{ id: '9', projectKey: 'HELP', projectName: 'Help desk' }] });
    await runAll(site);
    expect(site.state!.projectKey).toBe('HELP');
  });

  it('asks for a project when there is none, or several and no Ferma one', async () => {
    const none = fakeSite({ desks: [] });
    await expect(runAll(none)).rejects.toThrow(/Create a service space/);
    const several = fakeSite({ desks: [{ id: '1', projectKey: 'A', projectName: 'A' }, { id: '2', projectKey: 'B', projectName: 'B' }] });
    await expect(runAll(several)).rejects.toBeInstanceOf(NeedsProjectError);
    expect(several.state!.completed).not.toContain('project');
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
