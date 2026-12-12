import { createRoot } from 'react-dom/client';
import Heading from '@atlaskit/heading';
import Lozenge from '@atlaskit/lozenge';
import SectionMessage, { SectionMessageAction } from '@atlaskit/section-message';
import Spinner from '@atlaskit/spinner';
import { Box, Inline, Stack, Text, xcss } from '@atlaskit/primitives';
import { enableJiraTheme } from '../shared/theme';
import { useInvoke } from '../shared/useStatus';
import { HeadroomChip } from '../shared/Headroom';

interface PanelJob {
  id: string;
  name: string;
  start: string;
  end: string;
  durationMin: number;
  duration: { source: 'template' | 'learned' | 'override'; text: string };
  mechanics: string[];
  critical: boolean;
  explanation: string;
  spare: { serial: string; location: string; availableAt: string; borrowedFromCarId: string | null } | null;
}

interface FaultContext {
  issueKey: string | null;
  fault: { carNumber: number; severity: string; summary: string } | null;
  trackTimeZone?: string;
  homeTimeZone?: string;
  car?: { number: number; headroomMin: number | null; nextSession: { id: string; start: string } | null; readyAt: string };
  jobs?: PanelJob[];
  unscheduled?: { id: string; name: string; reason: string }[];
  rules: { version: string };
}

const tabular = { fontVariantNumeric: 'tabular-nums' } as const;
const time = (iso: string, tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const LOCATION: Record<string, string> = { garage: 'in the garage', truck: 'in the truck', in_transit: 'in transit', factory: 'at the factory' };

const jobStyle = xcss({
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.medium',
  padding: 'space.100',
});
const criticalStyle = xcss({ borderColor: 'color.border.bold', borderWidth: 'border.width.selected' });

function FaultPanel() {
  const ctx = useInvoke<FaultContext>('getFaultContext');
  if (ctx.state === 'loading') return <Spinner label="Loading the plan" />;
  if (ctx.state === 'error')
    return (
      <SectionMessage appearance="error" title="Couldn't load this fault's plan" actions={[<SectionMessageAction key="retry" onClick={ctx.retry}>Retry</SectionMessageAction>]}>
        <Text>{ctx.message}</Text>
      </SectionMessage>
    );
  const d = ctx.data;
  if (!d.fault || !d.car || !d.jobs) return <Text color="color.text.subtle">{d.issueKey ?? 'This request'} is not a Ferma fault.</Text>;
  const tz = d.trackTimeZone!;
  const home = d.homeTimeZone!;
  const onCritical = d.jobs.some((j) => j.critical);

  return (
    <Box padding="space.100">
      <Stack space="space.150">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Text weight="bold">Car {d.car.number}</Text>
          {d.car.headroomMin != null && <HeadroomChip minutes={d.car.headroomMin} />}
          {d.car.nextSession && (
            <Text color="color.text.subtle">
              to {d.car.nextSession.id} at <span style={tabular}>{time(d.car.nextSession.start, tz)}</span>
            </Text>
          )}
          {onCritical ? <Lozenge appearance="inprogress">On the critical path</Lozenge> : <Lozenge>Not on the critical path</Lozenge>}
        </Inline>
        <Heading size="xsmall">Jobs for this fault</Heading>
        {d.jobs.map((j) => (
          <Box key={j.id} xcss={j.critical ? [jobStyle, criticalStyle] : jobStyle}>
            <Stack space="space.050">
              <Inline space="space.100" spread="space-between" alignBlock="center">
                <Text weight="medium">{j.name}</Text>
                <span style={tabular} title={`${time(j.start, home)}–${time(j.end, home)} home time`}>
                  <Text>
                    {time(j.start, tz)}–{time(j.end, tz)}
                  </Text>
                </span>
              </Inline>
              <Text size="small" color="color.text.subtle">
                {j.mechanics.join(', ')} · <span style={tabular}>{j.durationMin} min</span>
                {j.spare &&
                  ` · spare ${j.spare.serial} ${LOCATION[j.spare.location] ?? j.spare.location}${j.spare.borrowedFromCarId ? `, borrowed from car ${j.spare.borrowedFromCarId.replace('car-', '')}` : ''}`}
              </Text>
              <Inline space="space.075" alignBlock="center" shouldWrap>
                <Lozenge appearance={j.duration.source === 'learned' ? 'new' : 'default'}>
                  {j.duration.source === 'learned' ? 'Learned' : j.duration.source === 'template' ? 'Template' : 'Option'}
                </Lozenge>
                <Text size="small" color="color.text.subtle">
                  <span style={tabular}>{j.duration.text}</span>
                </Text>
              </Inline>
              <Text size="small" color="color.text.subtlest">
                {j.explanation}
              </Text>
            </Stack>
          </Box>
        ))}
        {d.unscheduled?.map((u) => (
          <SectionMessage key={u.id} appearance="information" title={`${u.name} can't be scheduled`}>
            <Text>{u.reason}</Text>
          </SectionMessage>
        ))}
        <Text size="small" color="color.text.subtlest">
          Rules file v{d.rules.version}
        </Text>
      </Stack>
    </Box>
  );
}

enableJiraTheme().finally(() => createRoot(document.getElementById('root')!).render(<FaultPanel />));
