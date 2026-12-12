import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { invoke } from '@forge/bridge';
import Button from '@atlaskit/button/new';
import DynamicTable from '@atlaskit/dynamic-table';
import { Label } from '@atlaskit/form';
import Heading from '@atlaskit/heading';
import Lozenge from '@atlaskit/lozenge';
import SectionMessage, { SectionMessageAction } from '@atlaskit/section-message';
import Select from '@atlaskit/select';
import Spinner from '@atlaskit/spinner';
import { Box, Inline, Stack, Text, xcss } from '@atlaskit/primitives';
import { enableJiraTheme } from '../shared/theme';
import { useInvoke } from '../shared/useStatus';
import { SetupDemo, type Status } from '../shared/SetupDemo';

interface JobTemplate {
  key: string;
  name: string;
  durationMin: number;
  skill: string;
  crew: number;
  sparePartTypeId: string | null;
  predecessors: string[];
  parcFerme: { kind: 'permitted' | 'needs_td_approval' | 'not_permitted'; b2ItemId?: string; reason?: string };
}

interface SetupData {
  seed: { completed: number; total: number; done: boolean; projectKey: string | null; lastError: string | null };
  faultProject: string | null;
  assets: { schemaName: string; schemaKey: string; schemaId: string | null; types: { name: string; description: string; typeId: string | null; attributes: string[]; objects: number }[] };
  weekend: {
    event: { name: string; circuit: string; format: string; season: number; trackTimeZone: string; homeTimeZone: string };
    sessions: { id: string; start: string; end: string }[];
    curfewWindows: { id: string; start: string; end: string; article: string }[];
    demoNow: string | null;
    team: { name: string; curfewExceptionsUsed: Record<string, number>; spareChassisBuildMin: number };
    cars: { id: string; number: number; chassis: string }[];
    mechanics: { id: string; name: string; skills: string[]; carId: string | null }[];
    faultTypes: { id: string; name: string; partTypeId: string; keywords?: string[]; jobs: JobTemplate[] }[];
    learned: { minSamples: number; percentile: number; historyJobs: number; estimates: Record<string, { minutes: number; source: 'template' | 'learned'; text: string }> };
    partTypes: { id: string; name: string; partNumber: string }[];
    addedFaults: (string | null)[];
  } | null;
}

const tabular = { fontVariantNumeric: 'tabular-nums' } as const;
const sectionStyle = xcss({ maxWidth: '1100px' });
const when = (iso: string, tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const PF: Record<JobTemplate['parcFerme']['kind'], string> = { permitted: 'Permitted', needs_td_approval: 'TD approval', not_permitted: 'Not permitted' };

function Setup() {
  const [reload, setReload] = useState(0);
  const setup = useInvoke<SetupData>('getSetup', reload);
  const status = useInvoke<Status>('getStatus', reload);
  const refresh = () => setReload((n) => n + 1);
  const [resetNote, setResetNote] = useState<string[] | null>(null);
  // Keep showing the last loaded data while a refresh runs, so messages on the page survive it.
  const [last, setLast] = useState<{ setup: SetupData; status: Status } | null>(null);
  useEffect(() => {
    if (setup.state === 'ready' && status.state === 'ready') setLast({ setup: setup.data, status: status.data });
  }, [setup, status]);

  if ((setup.state === 'loading' || status.state === 'loading') && !last) return <Spinner label="Loading setup" />;
  if (setup.state === 'error' || status.state === 'error')
    return (
      <SectionMessage
        appearance="error"
        title="Couldn't load Ferma setup"
        actions={[<SectionMessageAction key="retry" onClick={refresh}>Retry</SectionMessageAction>]}
      >
        <Text>{setup.state === 'error' ? setup.message : status.state === 'error' ? status.message : ''}</Text>
      </SectionMessage>
    );
  const d = setup.state === 'ready' ? setup.data : last!.setup;
  const statusData = status.state === 'ready' ? status.data : last!.status;
  const w = d.weekend;
  const tz = w?.event.trackTimeZone ?? 'UTC';
  const partName = (id: string | null) => (id ? w?.partTypes.find((p) => p.id === id)?.name ?? id : '');

  return (
    <Box padding="space.300">
      <Stack space="space.500" xcss={sectionStyle}>
        <Stack space="space.100">
          <Text color="color.text.subtle">
            Where Ferma logs faults, the demo weekend, and the data the scheduler plans with. Times are track local time.
          </Text>
        </Stack>

        <Stack space="space.200">
          <Heading size="medium">Demo weekend</Heading>
          {!statusData.seed.done ? (
            <SetupDemo status={statusData} onDone={refresh} />
          ) : (
            <DemoControls
              d={d}
              note={resetNote}
              onReset={(still) => {
                setResetNote(still);
                refresh();
              }}
            />
          )}
        </Stack>

        <FaultProject current={d.faultProject} loadedInto={d.seed.projectKey} onChanged={refresh} />

        {w && (
          <>
            <Stack space="space.150">
              <Heading size="medium">Timetable</Heading>
              <Text color="color.text.subtle">
                {w.event.name}, {w.event.circuit} · {w.event.format === 'standard' ? 'standard weekend' : 'sprint weekend'} · {w.event.season} season · track time{' '}
                {w.event.trackTimeZone}, team home time {w.event.homeTimeZone}
              </Text>
              <DynamicTable
                head={{ cells: [{ key: 's', content: 'Session' }, { key: 'a', content: 'Starts' }, { key: 'b', content: 'Ends' }] }}
                rows={w.sessions.map((s) => ({
                  key: s.id,
                  cells: [
                    { key: 's', content: s.id },
                    { key: 'a', content: <span style={tabular} title={`${when(s.start, w.event.homeTimeZone)} home time`}>{when(s.start, tz)}</span> },
                    { key: 'b', content: <span style={tabular}>{when(s.end, tz)}</span> },
                  ],
                }))}
              />
              <Text weight="medium">Curfew windows (from the rules file)</Text>
              <DynamicTable
                head={{ cells: [{ key: 'p', content: 'Period' }, { key: 'a', content: 'From' }, { key: 'b', content: 'Until' }, { key: 'c', content: 'Exceptions used this season' }, { key: 'r', content: 'Article' }] }}
                rows={w.curfewWindows.map((c) => ({
                  key: c.id,
                  cells: [
                    { key: 'p', content: c.id },
                    { key: 'a', content: <span style={tabular}>{when(c.start, tz)}</span> },
                    { key: 'b', content: <span style={tabular}>{when(c.end, tz)}</span> },
                    { key: 'c', content: <span style={tabular}>{w.team.curfewExceptionsUsed[c.id] ?? 0}</span> },
                    { key: 'r', content: c.article },
                  ],
                }))}
              />
            </Stack>

            <Stack space="space.150">
              <Heading size="medium">Cars and mechanics</Heading>
              <Text color="color.text.subtle">
                {w.team.name}: {w.cars.map((c) => `car ${c.number} (chassis ${c.chassis})`).join(', ')}. Spare chassis build-up estimate: {w.team.spareChassisBuildMin} min.
              </Text>
              <DynamicTable
                head={{ cells: [{ key: 'n', content: 'Mechanic' }, { key: 'c', content: 'Car' }, { key: 's', content: 'Skills' }] }}
                rows={w.mechanics.map((m) => ({
                  key: m.id,
                  cells: [
                    { key: 'n', content: m.name },
                    { key: 'c', content: m.carId ? `Car ${w.cars.find((c) => c.id === m.carId)?.number}` : 'Shared' },
                    { key: 's', content: <Inline space="space.050" shouldWrap>{m.skills.map((s) => <Lozenge key={s}>{s}</Lozenge>)}</Inline> },
                  ],
                }))}
              />
            </Stack>

            <Stack space="space.200">
              <Heading size="medium">Job templates</Heading>
              <Text color="color.text.subtle">
                Each fault type becomes these jobs. Durations are minutes. "Planned" is what the scheduler uses: the {w.learned.percentile}th percentile of past jobs once there
                are {w.learned.minSamples} or more ({w.learned.historyJobs} resolved jobs on record), otherwise the template. The parc fermé column links the job to Appendix
                B2 (see the Rules tab on the board).
              </Text>
              {w.faultTypes.map((ft) => (
                <Stack key={ft.id} space="space.075">
                  <Inline space="space.100" alignBlock="center" shouldWrap>
                    <Text weight="bold">{ft.name}</Text>
                    <Text size="small" color="color.text.subtle">
                      part: {partName(ft.partTypeId)}
                      {ft.keywords?.length ? ` · recognised by: ${ft.keywords.join(', ')}` : ''}
                    </Text>
                  </Inline>
                  <DynamicTable
                    head={{
                      cells: [
                        { key: 'j', content: 'Job' },
                        { key: 'd', content: 'Template' },
                        { key: 'l', content: 'Planned' },
                        { key: 's', content: 'Skill' },
                        { key: 'c', content: 'Crew' },
                        { key: 'p', content: 'Spare' },
                        { key: 'a', content: 'After' },
                        { key: 'f', content: 'Parc fermé' },
                      ],
                    }}
                    rows={ft.jobs.map((j) => ({
                      key: j.key,
                      cells: [
                        { key: 'j', content: j.name },
                        { key: 'd', content: <span style={tabular}>{j.durationMin}</span> },
                        {
                          key: 'l',
                          content: (() => {
                            const e = w.learned.estimates[`${ft.id}/${j.key}`];
                            return e ? (
                              <span style={tabular} title={e.text}>
                                {e.minutes} {e.source === 'learned' ? 'learned' : 'template'}
                              </span>
                            ) : (
                              '—'
                            );
                          })(),
                        },
                        { key: 's', content: j.skill },
                        { key: 'c', content: <span style={tabular}>{j.crew}</span> },
                        { key: 'p', content: partName(j.sparePartTypeId) || '—' },
                        { key: 'a', content: j.predecessors.length ? j.predecessors.join(', ') : '—' },
                        { key: 'f', content: `${PF[j.parcFerme.kind]}${j.parcFerme.b2ItemId ? ` (${j.parcFerme.b2ItemId.replace('B2-', 'B2 §')})` : ''}` },
                      ],
                    }))}
                  />
                </Stack>
              ))}
            </Stack>
          </>
        )}

        <Stack space="space.150">
          <Heading size="medium">Assets mapping</Heading>
          <Text color="color.text.subtle">
            Ferma keeps cars, chassis, parts and spares in the Assets schema "{d.assets.schemaName}" (key {d.assets.schemaKey}
            {d.assets.schemaId ? `, id ${d.assets.schemaId}` : ', not created yet'}). Each object carries a "Ferma ID" so loading again finds it instead of duplicating it.
          </Text>
          <DynamicTable
            head={{ cells: [{ key: 't', content: 'Object type' }, { key: 'u', content: 'Holds' }, { key: 'a', content: 'Attributes' }, { key: 'n', content: 'Objects' }] }}
            rows={d.assets.types.map((t) => ({
              key: t.name,
              cells: [
                { key: 't', content: `${t.name}${t.typeId ? ` (type ${t.typeId})` : ''}` },
                { key: 'u', content: t.description },
                { key: 'a', content: t.attributes.join(', ') },
                { key: 'n', content: <span style={tabular}>{t.objects}</span> },
              ],
            }))}
          />
        </Stack>
      </Stack>
    </Box>
  );
}

function DemoControls({ d, note: done, onReset }: { d: SetupData; note: string[] | null; onReset: (stillOpen: string[]) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function reset() {
    setBusy(true);
    setError(null);
    try {
      const r = (await invoke('resetDemo')) as { stillOpenInJira: (string | null)[] };
      onReset(r.stillOpenInJira.filter((k): k is string => !!k));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Stack space="space.150">
      <Text>
        Loaded into {d.seed.projectKey}. The demo clock started at FP3 + 35 minutes when it was loaded
        {d.weekend?.demoNow ? `; it is now ${when(d.weekend.demoNow, d.weekend.event.trackTimeZone)} at the track` : ''}.
      </Text>
      {d.weekend && d.weekend.addedFaults.length > 0 && (
        <Text color="color.text.subtle">Faults added since loading: {d.weekend.addedFaults.join(', ')}.</Text>
      )}
      <Box>
        <Button isLoading={busy} onClick={reset}>
          Reset the demo to its start
        </Button>
      </Box>
      <Text size="small" color="color.text.subtle">
        Restarts the demo clock and the plan, and forgets applied options, re-plans and added faults. Requests in Jira are not touched.
      </Text>
      {done && (
        <SectionMessage appearance="information" title="Demo reset">
          <Text>
            {done.length
              ? `Car 23 is back at −18 min. ${done.join(', ')} ${done.length === 1 ? 'is' : 'are'} still open in Jira; close ${done.length === 1 ? 'it' : 'them'} there, or Ferma picks ${done.length === 1 ? 'it' : 'them'} up again on the next update.`
              : 'Car 23 is back at −18 min.'}
          </Text>
        </SectionMessage>
      )}
      {error && (
        <SectionMessage appearance="error" title="Couldn't reset the demo">
          <Text>{error}</Text>
        </SectionMessage>
      )}
    </Stack>
  );
}

function FaultProject({ current, loadedInto, onChanged }: { current: string | null; loadedInto: string | null; onChanged: () => void }) {
  const [projects, setProjects] = useState<{ projectKey: string; projectName?: string }[] | null>(null);
  const [selected, setSelected] = useState<string | null>(current);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    invoke('listServiceProjects')
      .then((r) => {
        const x = r as { projects: { projectKey: string; projectName?: string }[]; selectedKey: string | null };
        setProjects(x.projects);
        setSelected((s) => s ?? x.selectedKey);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  const options = (projects ?? []).map((p) => ({ label: `${p.projectName ?? p.projectKey} (${p.projectKey})`, value: p.projectKey }));
  async function save() {
    if (!selected) return;
    setSaving(true);
    setError(null);
    try {
      await invoke('setFaultProject', { projectKey: selected });
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Stack space="space.150">
      <Heading size="medium">Fault project</Heading>
      <Text color="color.text.subtle">
        The Jira Service Management project whose requests Ferma reads as faults. New requests there are planned automatically.
      </Text>
      <Box xcss={xcss({ width: '420px' })}>
        <Stack space="space.075">
          <Label htmlFor="setup-project">Service project</Label>
          <Select inputId="setup-project" isLoading={projects === null} options={options} value={options.find((o) => o.value === selected) ?? null} onChange={(o) => setSelected(o?.value ?? null)} />
        </Stack>
      </Box>
      <Inline space="space.150" alignBlock="center">
        <Button appearance="primary" isDisabled={!selected || selected === current} isLoading={saving} onClick={save}>
          Save
        </Button>
        {loadedInto && selected && selected !== loadedInto && (
          <Text size="small" color="color.text.subtle">
            The demo was loaded into {loadedInto}; a new project is used the next time the demo is loaded.
          </Text>
        )}
      </Inline>
      {error && (
        <SectionMessage appearance="error" title="Couldn't save">
          <Text>{error}</Text>
        </SectionMessage>
      )}
    </Stack>
  );
}

enableJiraTheme().finally(() => createRoot(document.getElementById('root')!).render(<Setup />));
