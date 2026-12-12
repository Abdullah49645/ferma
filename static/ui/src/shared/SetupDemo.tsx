import { useEffect, useState } from 'react';
import { invoke, router } from '@forge/bridge';
import Button from '@atlaskit/button/new';
import { Label } from '@atlaskit/form';
import Select from '@atlaskit/select';
import EmptyState from '@atlaskit/empty-state';
import ProgressBar from '@atlaskit/progress-bar';
import SectionMessage, { SectionMessageAction } from '@atlaskit/section-message';
import { Box, Stack, Text, xcss } from '@atlaskit/primitives';

const tabular = { fontVariantNumeric: 'tabular-nums' } as const;

export interface Status {
  rules: { version: string; sourceTitle: string; sourceIssue: number };
  seed: { completed: number; total: number; done: boolean; lastError: string | null };
}

interface StepResult {
  done: boolean;
  completed: number;
  total: number;
  message: string;
}

interface ServiceProject {
  id: string;
  projectKey: string;
  projectName?: string;
}

type SeedReply = StepResult | { needsProject: true; message: string };

/** Install-incomplete state: pick the service project for fault requests, then one click seeds everything. */
export function SetupDemo({ status, onDone }: { status: Status; onDone: () => void }) {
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

