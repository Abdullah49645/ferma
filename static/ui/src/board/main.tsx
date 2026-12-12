import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { invoke, router } from '@forge/bridge';
import Button from '@atlaskit/button/new';
import { Label } from '@atlaskit/form';
import Select from '@atlaskit/select';
import EmptyState from '@atlaskit/empty-state';
import Heading from '@atlaskit/heading';
import Lozenge from '@atlaskit/lozenge';
import ProgressBar from '@atlaskit/progress-bar';
import SectionMessage, { SectionMessageAction } from '@atlaskit/section-message';
import Spinner from '@atlaskit/spinner';
import { Box, Inline, Stack, Text, xcss } from '@atlaskit/primitives';
import { enableJiraTheme } from '../shared/theme';
import { useInvoke } from '../shared/useStatus';
import { HeadroomChip } from '../shared/Headroom';
import { OptionsDrawer, type ApplyResult } from './OptionsDrawer';
import { Timeline, type TimelineData } from './Timeline';
import { AutoDismissFlag, FlagGroup } from '@atlaskit/flag';

interface Status {
  rules: { version: string; sourceTitle: string; sourceIssue: number };
  seed: { completed: number; total: number; done: boolean; lastError: string | null };
}

interface StepResult {
  done: boolean;
  completed: number;
  total: number;
  message: string;
}

interface WeekendSummary {
  event: { name: string; trackTimeZone: string; homeTimeZone: string; sessions: { id: string; start: string; end: string }[] };
  team: string;
  demoNow: string;
  plannedAt: string;
  cars: {
    id: string;
    number: number;
    chassis: string;
    openFaults: number;
    plan: {
      readyAt: string;
      nextSession: { id: string; start: string } | null;
      headroomMin: number | null;
      criticalPathMin: number;
      blocker: string | null;
    } | null;
    applied: { title: string; by: string; at: string } | null;
  }[];
  timeline: TimelineData;
  curfewExceptions: { id: string; allowed: number; left: number }[];
  events: { at: string; text: string; issueKey?: string }[];
  triage: { issueKey: string; summary: string; reason: string; at: string }[];
  inbox: { id: string; issueKey: string | null; carNumber?: number; summary: string; severity: string; loggedAt: string }[];
}

const tabular = { fontVariantNumeric: 'tabular-nums' } as const;

const duration = (min: number) => (min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min` : `${min} min`);

const trackTime = (iso: string, tz: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', weekday: 'short' }).format(new Date(iso));

function countdown(fromIso: string, toIso: string): string {
  const mins = Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 60_000);
  if (mins <= 0) return 'now';
  const h = Math.floor(mins / 60);
  return h > 0 ? `${h}h ${String(mins % 60).padStart(2, '0')}m` : `${mins} min`;
}

const cardStyle = xcss({
  backgroundColor: 'elevation.surface.raised',
  boxShadow: 'elevation.shadow.raised',
  borderRadius: 'radius.large',
  padding: 'space.200',
  width: '360px',
});

interface ServiceProject {
  id: string;
  projectKey: string;
  projectName?: string;
}

type SeedReply = StepResult | { needsProject: true; message: string };

/** Install-incomplete state: pick the service project for fault requests, then one click seeds everything. */
function SetupDemo({ status, onDone }: { status: Status; onDone: () => void }) {
  const [progress, setProgress] = useState({ completed: status.seed.completed, total: status.seed.total, message: '' });
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(status.seed.lastError);
  const [projects, setProjects] = useState<ServiceProject[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function loadProjects() {
    setProjects(null);
    const r = (await invoke('listServiceProjects')) as { projects: ServiceProject[]; selectedKey: string | null };
    setProjects(r.projects);
    setSelected((current) => (current && r.projects.some((p) => p.projectKey === current) ? current : r.selectedKey));
  }

  useEffect(() => {
    loadProjects().catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  async function run() {
    setRunning(true);
    setError(null);
    setNotice(null);
    try {
      for (;;) {
        const r = (await invoke('seedStep', { projectKey: selected ?? undefined })) as SeedReply;
        if ('needsProject' in r) {
          setNotice(r.message);
          await loadProjects();
          return;
        }
        setProgress({ completed: r.completed, total: r.total, message: r.message });
        if (r.done) break;
      }
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  }

  const options = (projects ?? []).map((p) => ({ label: `${p.projectName ?? p.projectKey} (${p.projectKey})`, value: p.projectKey }));
  const noProjects = projects !== null && projects.length === 0;

  return (
    <Stack space="space.300" alignInline="center">
      <EmptyState
        header="Load the demo weekend"
        description="Creates a Ferma Assets schema (cars, chassis, parts, spares), logs the live faults in the service project you pick, and loads Meridian Racing mid-FP3 at the Valmont Grand Prix. Safe to run again."
        primaryAction={
          <Button appearance="primary" isLoading={running} isDisabled={!selected} onClick={run}>
            {status.seed.completed > 0 && !status.seed.done ? 'Resume loading' : 'Load demo weekend'}
          </Button>
        }
      />
      <Box xcss={xcss({ width: '420px' })}>
        <Stack space="space.075">
          <Label htmlFor="ferma-project">Log demo faults in</Label>
          <Select
            inputId="ferma-project"
            isLoading={projects === null}
            isDisabled={running || noProjects}
            options={options}
            value={options.find((o) => o.value === selected) ?? null}
            onChange={(o) => setSelected(o?.value ?? null)}
            placeholder={noProjects ? 'No service projects yet' : 'Choose a service project'}
          />
          <Text size="small" color="color.text.subtle">
            Five demo fault requests will be created there. A dedicated project, such as "Ferma Race Faults", keeps them apart.
          </Text>
        </Stack>
      </Box>
      {(noProjects || notice) && (
        <Box xcss={xcss({ maxWidth: '640px' })}>
          <SectionMessage
            appearance="information"
            title={noProjects ? 'Create a service project first' : 'Choose a service project'}
            actions={[
              ...(noProjects
                ? [<SectionMessageAction key="create" onClick={() => router.open('/jira/projects')}>Create a service space</SectionMessageAction>]
                : []),
              <SectionMessageAction key="refresh" onClick={() => void loadProjects()}>Refresh list</SectionMessageAction>,
            ]}
          >
            <Text>
              {notice ??
                'Ferma logs faults as Jira Service Management requests. In Spaces, create a space, choose Service management and any template, then refresh this list.'}
            </Text>
          </SectionMessage>
        </Box>
      )}
      {(running || progress.completed > 0) && (
        <Box xcss={xcss({ width: '420px' })}>
          <Stack space="space.100">
            <ProgressBar value={progress.completed / progress.total} ariaLabel="Loading demo weekend" />
            <Text color="color.text.subtle">
              <span style={tabular}>
                Step {progress.completed} of {progress.total}
              </span>
              {progress.message ? ` · ${progress.message}` : ''}
            </Text>
          </Stack>
        </Box>
      )}
      {error && (
        <Box xcss={xcss({ maxWidth: '640px' })}>
          <SectionMessage appearance="error" title="Loading stopped" actions={[<SectionMessageAction key="retry" onClick={run}>Retry</SectionMessageAction>]}>
            <Text>{error}</Text>
          </SectionMessage>
        </Box>
      )}
    </Stack>
  );
}

/** "Curfew opens in 3 h 12 min" or "In curfew until 07:00", plus exceptions left for that period. */
function CurfewStatus({ w }: { w: WeekendSummary }) {
  const now = w.demoNow;
  const tz = w.event.trackTimeZone;
  const current = w.timeline.curfewWindows.find((c) => c.start <= now && now < c.end);
  const upcoming = w.timeline.curfewWindows.find((c) => c.start > now);
  const period = current ?? upcoming;
  const exc = period && w.curfewExceptions.find((e) => e.id === period.id);
  return (
    <Text color="color.text.subtle">
      {current ? (
        <>
          In curfew ({current.id}) until <span style={tabular}>{trackTime(current.end, tz)}</span>
        </>
      ) : upcoming ? (
        <>
          Curfew ({upcoming.id}) opens in <span style={tabular}>{countdown(now, upcoming.start)}</span>
        </>
      ) : (
        'No curfew left this weekend'
      )}
      {exc && (
        <>
          {' · '}
          <span style={tabular}>
            {exc.left} of {exc.allowed}
          </span>{' '}
          {exc.id} exceptions left
        </>
      )}
    </Text>
  );
}

function WeekendBoard({ w, onChanged }: { w: WeekendSummary; onChanged: () => void }) {
  const tz = w.event.trackTimeZone;
  const [optionsCar, setOptionsCar] = useState<string | null>(null);
  const [autoOpened, setAutoOpened] = useState(false);
  const [flags, setFlags] = useState<{ id: number; result: ApplyResult }[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  async function act(name: string, fn: string) {
    setBusy(name);
    setActionError(null);
    try {
      await invoke(fn);
      onChanged();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }
  // The options drawer opens by itself once when a car is going to miss the next session.
  useEffect(() => {
    const short = w.cars.find((c) => c.plan?.headroomMin != null && c.plan.headroomMin < 0);
    if (short && !autoOpened) {
      setOptionsCar(short.id);
      setAutoOpened(true);
    }
  }, [w, autoOpened]);
  const running = w.event.sessions.find((s) => s.start <= w.demoNow && w.demoNow < s.end);
  const next = w.event.sessions.find((s) => s.start > w.demoNow);
  return (
    <Stack space="space.300">
      <Inline space="space.300" alignBlock="center" shouldWrap>
        <Heading size="large">{w.event.name}</Heading>
        {running && <Lozenge appearance="inprogress">{running.id} running</Lozenge>}
        <CurfewStatus w={w} />
        {next && (
          <Text>
            Next: <strong>{next.id}</strong> at <span style={tabular} title={trackTime(next.start, w.event.homeTimeZone) + ' home time'}>{trackTime(next.start, tz)}</span>{' '}
            · starts in <span style={tabular}>{countdown(w.demoNow, next.start)}</span>
          </Text>
        )}
      </Inline>
      <Inline space="space.200" shouldWrap>
        {w.cars.map((c) => (
          <Box key={c.id} xcss={cardStyle}>
            <Stack space="space.100">
              <Inline space="space.150" alignBlock="center" spread="space-between">
                <Heading size="medium">Car {c.number}</Heading>
                {c.plan?.headroomMin != null && <HeadroomChip minutes={c.plan.headroomMin} />}
              </Inline>
              <Text color="color.text.subtle">Chassis {c.chassis}</Text>
              <Text>
                <span style={tabular}>{c.openFaults}</span> open {c.openFaults === 1 ? 'fault' : 'faults'}
                {c.plan && c.openFaults > 0 && (
                  <>
                    {' · '}ready <span style={tabular} title={trackTime(c.plan.readyAt, w.event.homeTimeZone) + ' home time'}>{trackTime(c.plan.readyAt, tz)}</span>
                    {' · '}critical path <span style={tabular}>{duration(c.plan.criticalPathMin)}</span>
                  </>
                )}
              </Text>
              {c.plan?.headroomMin != null && c.plan.nextSession && (
                <Text color="color.text.subtle">
                  {c.plan.headroomMin >= 0 ? 'Makes' : 'Misses'} {c.plan.nextSession.id} at{' '}
                  <span style={tabular}>{trackTime(c.plan.nextSession.start, tz)}</span>
                </Text>
              )}
              {c.plan?.blocker && <Text color="color.text.subtlest">{c.plan.blocker}</Text>}
              {!c.plan && <Text color="color.text.subtlest">No plan yet.</Text>}
              {c.applied && (
                <Text size="small" color="color.text.subtle">
                  Plan in force: {c.applied.title} · chosen by {c.applied.by} at <span style={tabular}>{trackTime(c.applied.at, tz)}</span>
                </Text>
              )}
              <Box>
                <Button appearance="subtle" onClick={() => setOptionsCar(c.id)}>
                  Options
                </Button>
              </Box>
            </Stack>
          </Box>
        ))}
      </Inline>
      <OptionsDrawer
        carId={optionsCar}
        onClose={() => setOptionsCar(null)}
        onApplied={(result) => {
          setFlags((f) => [{ id: Date.now(), result }, ...f]);
          onChanged();
        }}
      />
      <FlagGroup onDismissed={(id) => setFlags((f) => f.filter((x) => x.id !== id))}>
        {flags.map(({ id, result }) => (
          <AutoDismissFlag
            key={id}
            id={id}
            icon={<span />}
            title={`Plan applied: ${result.applied}`}
            description={
              result.commented.length
                ? `Noted on ${result.commented.join(', ')}${result.failed.length ? `; couldn't comment on ${result.failed.join(', ')}` : ''}.`
                : result.failed.length
                  ? `Couldn't comment on ${result.failed.join(', ')}.`
                  : 'No open fault requests to note it on.'
            }
          />
        ))}
      </FlagGroup>
      <Inline space="space.150" alignBlock="center" shouldWrap>
        <Text size="small" color="color.text.subtlest">
          Plan made at <span style={tabular}>{trackTime(w.plannedAt, tz)}</span> by the deterministic scheduler.
        </Text>
        <Button appearance="subtle" spacing="compact" isLoading={busy === 'replan'} onClick={() => act('replan', 'replanNow')}>
          Re-plan now
        </Button>
        <Button appearance="subtle" spacing="compact" isLoading={busy === 'fault'} onClick={() => act('fault', 'logDemoFault')}>
          Log a test fault for car 2
        </Button>
      </Inline>
      {actionError && (
        <SectionMessage appearance="error" title="That didn't work">
          <Text>{actionError}</Text>
        </SectionMessage>
      )}
      <Timeline
        data={w.timeline}
        cars={w.cars}
        sessions={w.event.sessions}
        now={w.demoNow}
        plannedAt={w.plannedAt}
        nextSession={next}
        tz={tz}
        homeTz={w.event.homeTimeZone}
      />
      {w.events.length > 0 && (
        <Stack space="space.050">
          <Heading size="xsmall">Re-plans</Heading>
          {w.events.slice(0, 5).map((e, i) => (
            <Text key={i} size="small" color="color.text.subtle">
              <span style={tabular}>{trackTime(e.at, tz)}</span> · {e.text}
            </Text>
          ))}
        </Stack>
      )}
      {w.triage.length > 0 && (
        <SectionMessage appearance="information" title="Requests Ferma couldn't read">
          <Stack space="space.050">
            {w.triage.map((t) => (
              <Text key={t.issueKey}>
                {t.issueKey}: {t.summary}. {t.reason}
              </Text>
            ))}
          </Stack>
        </SectionMessage>
      )}
      <Stack space="space.100">
        <Heading size="small">Fault inbox</Heading>
        {w.inbox.length === 0 && <Text>Both cars clear.</Text>}
        {w.inbox.map((f) => (
          <Inline key={f.id} space="space.150" alignBlock="center">
            <span style={tabular}>{trackTime(f.loggedAt, tz)}</span>
            {/* Neutral styles only: green, amber and red are reserved for headroom. */}
            <Lozenge appearance={f.severity === 'minor' ? 'default' : 'new'} isBold={f.severity === 'critical'}>
              {f.severity}
            </Lozenge>
            <Text weight="bold">Car {f.carNumber}</Text>
            <Text>{f.summary}</Text>
            {f.issueKey && <Text color="color.text.subtlest">{f.issueKey}</Text>}
          </Inline>
        ))}
      </Stack>
    </Stack>
  );
}

function Board() {
  const [reload, setReload] = useState(0);
  const status = useInvoke<Status>('getStatus', reload);
  const [weekend, setWeekend] = useState<WeekendSummary | null | undefined>(undefined);

  const [summaryKey, setSummaryKey] = useState(0);
  // Live board: pick up new faults from JSM and move the clock every 30 seconds.
  useEffect(() => {
    const t = setInterval(() => setSummaryKey((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (status.state === 'ready' && status.data.seed.done) invoke<WeekendSummary | null>('getWeekendSummary').then((w) => setWeekend(w as WeekendSummary | null));
  }, [status, summaryKey]);

  return (
    <Box padding="space.300" backgroundColor="elevation.surface">
      {status.state === 'loading' && <Spinner label="Loading Ferma" />}
      {status.state === 'error' && (
        <SectionMessage appearance="error" title="Couldn't reach Ferma" actions={[<SectionMessageAction key="retry" onClick={status.retry}>Retry</SectionMessageAction>]}>
          <Text>{status.message}</Text>
        </SectionMessage>
      )}
      {status.state === 'ready' && !status.data.seed.done && <SetupDemo status={status.data} onDone={() => setReload((n) => n + 1)} />}
      {status.state === 'ready' && status.data.seed.done && (weekend ? <WeekendBoard w={weekend} onChanged={() => setSummaryKey((n) => n + 1)} /> : <Spinner label="Loading weekend" />)}
    </Box>
  );
}

enableJiraTheme().finally(() => createRoot(document.getElementById('root')!).render(<Board />));
