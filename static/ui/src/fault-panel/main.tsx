import { createRoot } from 'react-dom/client';
import Spinner from '@atlaskit/spinner';
import { Box, Stack, Text } from '@atlaskit/primitives';
import { enableJiraTheme } from '../shared/theme';
import { useInvoke } from '../shared/useStatus';

interface FaultContext {
  issueKey: string | null;
  fault: { carId: string; severity: string; summary: string; faultTypeId: string } | null;
  rules: { version: string };
}

function FaultPanel() {
  const ctx = useInvoke<FaultContext>('getFaultContext');
  if (ctx.state === 'loading') return <Spinner label="Loading" />;
  if (ctx.state === 'error')
    return (
      <Text color="color.text.danger">
        Couldn't load this fault's plan. <button onClick={ctx.retry}>Retry</button>
      </Text>
    );
  return (
    <Box padding="space.100">
      <Stack space="space.100">
        <Text weight="bold">
          {ctx.data.fault
            ? `${ctx.data.fault.carId.replace('car-', 'Car ')} · ${ctx.data.fault.severity} · waiting for the scheduler`
            : `${ctx.data.issueKey ?? 'This request'} is not a Ferma fault.`}
        </Text>
        <Text color="color.text.subtle">Rules file v{ctx.data.rules.version}</Text>
      </Stack>
    </Box>
  );
}

enableJiraTheme().finally(() => createRoot(document.getElementById('root')!).render(<FaultPanel />));
