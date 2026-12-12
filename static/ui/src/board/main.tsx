import { createRoot } from 'react-dom/client';
import Heading from '@atlaskit/heading';
import Spinner from '@atlaskit/spinner';
import { Box, Inline, Stack, Text } from '@atlaskit/primitives';
import { token } from '@atlaskit/tokens';
import { enableJiraTheme } from '../shared/theme';
import { HeadroomChip } from '../shared/Headroom';
import { useInvoke } from '../shared/useStatus';

interface Status {
  app: string;
  serverTime: string;
  rules: { version: string; sourceTitle: string; sourceIssue: number; openAmbiguities: number };
}

function Board() {
  const status = useInvoke<Status>('getStatus');
  return (
    <Box padding="space.300" backgroundColor="elevation.surface">
      <Stack space="space.200">
        <Heading size="large">Ferma · Weekend Board</Heading>
        {status.state === 'loading' && <Spinner label="Loading plan" />}
        {status.state === 'error' && (
          <Text color="color.text.danger">
            Couldn't load the plan. <button onClick={status.retry}>Retry</button>
          </Text>
        )}
        {status.state === 'ready' && (
          <Stack space="space.100">
            <Inline space="space.100" alignBlock="center">
              <Text>Headroom preview:</Text>
              <HeadroomChip minutes={6} />
              <HeadroomChip minutes={4} />
              <HeadroomChip minutes={-18} />
            </Inline>
            <Text>
              Rules file v{status.data.rules.version} · {status.data.rules.sourceTitle}, Issue{' '}
              {status.data.rules.sourceIssue}
            </Text>
            <span style={{ color: token('color.text.subtlest'), fontVariantNumeric: 'tabular-nums' }}>
              Backend reached at {status.data.serverTime}
            </span>
          </Stack>
        )}
      </Stack>
    </Box>
  );
}

enableJiraTheme().finally(() => createRoot(document.getElementById('root')!).render(<Board />));
